import {
  PublishError,
  type CoverImage,
  type FoundPost,
  type PlatformPublisher,
  type PublishFiles,
  type PublishTarget,
  type StepContext,
  type StepResult,
  type VerifyContext,
  type VerifyResult,
} from '@app/application'
import { hasCoverPermissions, type MetaUsage } from '@app/domain/platforms/meta'
import { z } from 'zod'
import { MetaError } from './errors.js'
import type { MetaFacebookPost, MetaResult, MetaTokenCredentials } from './graph-client.js'
import {
  classified,
  fetching,
  FIND_WINDOW_MS,
  lookForPosts,
  maybeGone,
  normalizeCaption,
  publishCallError,
  publishErrorOf,
  sendVideo,
  stepUsage,
  tokenCredentials,
  UPLOAD_START_WITHIN_MS,
  UPLOAD_TRIES,
  withUnreachable,
  type MetaPublisherDeps,
  type PostReads,
} from './publish-support.js'

// Publishing on a Facebook Page (spec §8.5, plan 07 Task 5), with the Page token read at every
// step and never kept. Written from Meta's reference and guides; not verified on the real
// Graph API (docs/platforms/meta.md §Pubblicazione, D-106).

/**
 * Unpublished photos and upload sessions are kept about a day (Page photos reference): a round
 * older than this is prepared again rather than risk a post with photos Meta dropped (D-106).
 */
const PREPARED_LIFETIME_MS = 23 * 3_600_000
/** The uncertain search reads this many latest posts (Scelta 7). */
const FIND_LIMIT = 25
/** The search starts a little before the step: the two clocks may not agree (Scelta 7). */
const CLOCK_SKEW_MS = 2 * 60_000

/**
 * A cover Meta refused once is tried again at the next round of the verification, then left:
 * a reel just `ready` may still refuse it for a while (review R5, not verified).
 */
const COVER_TRIES = 2

/** Meta's ids, and a Page post's `{page}_{post}`; `dry-run-…` in `META_MODE=dry-run`. */
const metaId = z.string().regex(/^[0-9A-Za-z_-]{1,80}$/)

/** What `post_targets.meta_ids` holds for a Facebook destination. */
const idsSchema = z.object({
  platform: z.literal('facebook'),
  /** When this round began: what it left on Meta is dropped after a day. */
  createdAt: z.iso.datetime(),
  /** Unpublished photos: the items of a multi-photo post, or the photo of a story. */
  photos: z.array(metaId),
  /** The upload session of a reel or a video story. */
  video: z.object({ id: metaId, uploaded: z.boolean() }).nullable(),
  /** The video goes by its address: Meta did not take its bytes (ADR 030). */
  videoByUrl: z.boolean().optional(),
  /** The sendings of its bytes that failed, up to `UPLOAD_TRIES`. */
  uploadFailures: z.number().int().nonnegative().optional(),
  /** The published post, video or story. */
  postId: metaId.nullable(),
  /**
   * Written just before the call that publishes, and cleared only when Meta said for sure that
   * it did nothing: a step found with it and without `postId` may be out (§9.5), so nothing on
   * it is ever repeated or thrown away, only searched.
   */
  publishingAt: z.iso.datetime().nullable().default(null),
  /**
   * The reel's cover (D-120.9), sent by the verification once Meta has processed the reel
   * (review R5): `pending` until then, `done`, `failed` (Meta refused it twice, or the image
   * was gone), `no_permission` (the connection lacks the two permissions of the cover). null:
   * no cover chosen. Never makes the post fail.
   */
  cover: z.enum(['pending', 'done', 'failed', 'no_permission']).nullable().default(null),
  /** The calls of the cover so far, at most `COVER_TRIES`. */
  coverTries: z.number().int().nonnegative().default(0),
  /**
   * The reel was seen processed and out, and a round is held only for its cover: at the last
   * round it is confirmed with this link whatever Meta answers then (a cover never undoes it).
   */
  coverHeld: z.object({ permalink: z.string().nullable() }).nullable().default(null),
})
type FacebookIds = z.infer<typeof idsSchema>

const freshIds = (now: Date): FacebookIds => ({
  platform: 'facebook',
  createdAt: now.toISOString(),
  photos: [],
  video: null,
  postId: null,
  publishingAt: null,
  cover: null,
  coverTries: 0,
  coverHeld: null,
})

/**
 * How a destination goes out on a Page. `photo` and `video` are one call that publishes, with
 * nothing to prepare; the others leave photos or an upload on Meta first.
 */
type Shape = 'photo' | 'multi_photo' | 'reel' | 'video' | 'photo_story' | 'video_story'

function shapeOf(
  target: PublishTarget,
  files: PublishFiles | null,
  ids: FacebookIds | null,
): Shape {
  switch (target.type) {
    case 'photo':
      return 'photo'
    case 'carousel':
      return 'multi_photo'
    case 'reel':
      return target.asVideo ? 'video' : 'reel'
    case 'story': {
      const kind = files?.items[0]?.kind ?? (ids?.video == null ? 'image' : 'video')
      return kind === 'video' ? 'video_story' : 'photo_story'
    }
  }
}

type PageEdge = 'published_posts' | 'videos' | 'video_reels'

/** Where the Page lists its posts of this shape (stories apart). */
const edgeOf = (shape: Shape): PageEdge =>
  shape === 'reel' ? 'video_reels' : shape === 'video' ? 'videos' : 'published_posts'

/** A Page destination fetches files of one kind; a reel's cover is sent as bytes. */
const fetchedKind = (files: PublishFiles) => files.items[0]?.kind ?? null

/** Only Facebook's own https links are kept; a path (`/reel/…`) is completed. */
function safePermalink(value: string | null): string | null {
  if (value === null) return null
  try {
    const url = new URL(value, 'https://www.facebook.com')
    return url.protocol === 'https:' &&
      /^((www|m|web)\.)?facebook\.com$/.test(url.hostname) &&
      url.port === '' &&
      url.username === '' &&
      url.password === ''
      ? url.toString()
      : null
  } catch {
    return null
  }
}

/**
 * Saved ids that do not read as ours but say a post came out, or was being published: never
 * start again from them.
 */
const hasPostId = (ids: unknown) =>
  typeof ids === 'object' &&
  ids !== null &&
  (typeof (ids as { postId?: unknown }).postId === 'string' ||
    typeof (ids as { publishingAt?: unknown }).publishingAt === 'string')

/** The call that publishes was sent and its answer never came: only the search can tell. */
const lostAnswer = () => new PublishError({ kind: 'uncertain', code: 'meta_error' })

const NO_USAGE: MetaUsage = { app: null, business: [] }

/** A refused cover: tried again at the next round while one is left. */
const retryOrFailed = (tries: number, ctx: VerifyContext): 'pending' | 'failed' =>
  !ctx.lastRound && tries < COVER_TRIES ? 'pending' : 'failed'

const optionalText = (key: string, text: string) => (text === '' ? {} : { [key]: text })

export function createFacebookPublisher(deps: MetaPublisherDeps): PlatformPublisher {
  const { client, clock } = deps

  const parse = (target: PublishTarget): FacebookIds | null => {
    const parsed = idsSchema.safeParse(target.metaIds)
    return parsed.success ? parsed.data : null
  }
  const expired = (ids: FacebookIds) =>
    clock.now().getTime() - new Date(ids.createdAt).getTime() >= PREPARED_LIFETIME_MS
  /** A Page id is digits: anything else would change the address of the calls. */
  const pageOf = (target: Pick<PublishTarget, 'account'>) => {
    const page = target.account.pageId ?? target.account.externalId
    if (!/^[0-9]{1,32}$/.test(page))
      throw new PublishError({ kind: 'permanent', code: 'permission_missing' })
    return page
  }

  /** The Page token, read with the connection's token for this step only (§8.5). */
  async function pageCredentials(
    target: Pick<PublishTarget, 'account' | 'credentials'>,
    signal: AbortSignal,
  ): Promise<MetaTokenCredentials> {
    const credentials = tokenCredentials(target.credentials)
    const read = await classified(
      clock,
      () => client.getPageAccessToken(credentials, pageOf(target), signal),
      { uncertainAs: 'transient' },
    )
    // no token: the connection has no task on the Page (it was taken away in the Business)
    if (read.data.accessToken === null)
      throw new PublishError({ kind: 'permanent', code: 'permission_missing' })
    return { accessToken: read.data.accessToken, appSecret: credentials.appSecret }
  }

  /** A call before the one that publishes: what it may have left on Meta is never a post. */
  const before = <T>(run: () => Promise<MetaResult<T>>) =>
    classified(clock, run, { uncertainAs: 'transient' })

  async function prepareRound(
    target: PublishTarget,
    files: PublishFiles,
    ctx: StepContext,
    ids: FacebookIds,
  ): Promise<StepResult> {
    const shape = shapeOf(target, files, ids)
    const startedAt = clock.now().getTime()
    let usage: MetaUsage = NO_USAGE
    const done = (): StepResult => ({
      outcome: 'done',
      metaIds: ids,
      externalPostId: null,
      permalink: null,
      ...stepUsage(usage),
    })
    const page = pageOf(target)
    // read for every shape: a Page without a task fails here, not at the minute of the post
    const credentials = await pageCredentials(target, ctx.signal)
    // one call publishes these: the file is fetched by Meta then (§8.5)
    if (shape === 'photo' || shape === 'video') return done()

    if (shape === 'multi_photo' || shape === 'photo_story') {
      const items = shape === 'photo_story' ? files.items.slice(0, 1) : files.items
      for (const [i, file] of items.entries()) {
        if (ids.photos[i] !== undefined) continue
        // a Page post holds only photos: the post's rules leave the videos out (D-51)
        if (file.kind !== 'image')
          throw new PublishError({ kind: 'permanent', code: 'media_rejected' })
        const made = await before(() =>
          client.createPagePhoto(
            credentials,
            page,
            { url: file.url, published: 'false' },
            ctx.signal,
          ),
        )
        usage = made.usage
        ids.photos.push(made.data.id)
        await ctx.saveIds(ids)
      }
      return done()
    }

    const [file] = files.items
    if (file?.kind !== 'video') throw new Error('a reel or a video story needs its video')
    const edge = shape === 'reel' ? 'video_reels' : 'video_stories'
    if (ids.video === null) {
      const started = await before(() =>
        client.startPageVideoUpload(credentials, page, edge, ctx.signal),
      )
      usage = started.usage
      ids.video = { id: started.data.videoId, uploaded: false }
      await ctx.saveIds(ids)
    }
    if (!ids.video.uploaded && ids.videoByUrl !== true) {
      const { id } = ids.video
      const later = (): StepResult => ({
        outcome: 'wait',
        reason: 'processing',
        metaIds: ids,
        retryAt: clock.now(),
        ...stepUsage(usage),
      })
      if (clock.now().getTime() - startedAt > UPLOAD_START_WITHIN_MS) return later()
      const result = await sendVideo(clock, file, ctx.signal, (video) =>
        client.uploadVideo(credentials, { videoId: id }, video, ctx.signal),
      )
      if (result.outcome === 'sent') {
        ids.video.uploaded = true
        await ctx.saveIds(ids)
        return done()
      }
      // a new session for the next one: what this one holds of the video is not known, and an
      // upload never finished is never a post
      ids.video = null
      ids.uploadFailures = (ids.uploadFailures ?? 0) + 1
      if (result.outcome === 'failed' && ids.uploadFailures < UPLOAD_TRIES) {
        await ctx.saveIds(ids)
        throw result.error
      }
      ids.videoByUrl = true
      await ctx.saveIds(ids)
      return later()
    }
    if (!ids.video.uploaded) {
      const video = ids.video
      let sent: Awaited<ReturnType<typeof client.uploadHostedVideo>>
      try {
        sent = await before(() =>
          client.uploadHostedVideo(credentials, video.id, file.url, ctx.signal),
        )
      } catch (err) {
        if (err instanceof PublishError && err.code === 'media_unreachable') {
          // Meta does not reach the video: the next round tries its bytes again, once
          ids.videoByUrl = false
          ids.video = null
          await ctx.saveIds(ids)
        }
        throw err
      }
      usage = sent.usage
      if (!sent.data.success) throw new PublishError({ kind: 'transient', code: 'meta_error' })
      video.uploaded = true
      await ctx.saveIds(ids)
    }
    return done()
  }

  /** The Page's posts of one kind, to tell one taken off (§9.6). */
  const readsOf = (
    credentials: MetaTokenCredentials,
    page: string,
    edge: PageEdge,
    signal: AbortSignal,
  ): PostReads => {
    const read = (of: PageEdge, id: string): Promise<MetaResult<unknown>> =>
      of === 'published_posts'
        ? client.getFacebookPost(credentials, id, signal)
        : client.getFacebookVideo(credentials, id, signal)
    return {
      async list(limit) {
        const list = await client.listPagePublished(credentials, page, { edge, limit }, signal)
        return { data: list.data.map((p) => p.id), usage: list.usage }
      },
      read: (id) => read(edge, id),
      // the only reel of a Page was taken off: its other posts tell whether it can be read
      async readElsewhere() {
        const other = edge === 'published_posts' ? 'videos' : 'published_posts'
        const list = await client.listPagePublished(
          credentials,
          page,
          { edge: other, limit: 1 },
          signal,
        )
        const [first] = list.data
        return first === undefined ? null : read(other, first.id)
      },
    }
  }

  /** The search's candidates: the Page's posts, videos, reels or stories. */
  async function candidates(
    credentials: MetaTokenCredentials,
    target: PublishTarget,
    shape: Shape,
    signal: AbortSignal,
  ): Promise<MetaFacebookPost[]> {
    const page = pageOf(target)
    if (shape === 'photo_story' || shape === 'video_story') {
      const stories = await before(() =>
        client.listPageStories(credentials, page, FIND_LIMIT, signal),
      )
      const kind = shape === 'video_story' ? 'video' : 'photo'
      return stories.data
        .filter((s) => s.mediaType === null || s.mediaType.toLowerCase() === kind)
        .map((s) => ({
          id: s.postId,
          message: null,
          createdAt: s.createdAt,
          isPublished: true,
          permalink: s.permalink,
        }))
    }
    const edge = edgeOf(shape)
    const list = await before(() =>
      client.listPagePublished(credentials, page, { edge, limit: FIND_LIMIT }, signal),
    )
    return list.data
  }

  return {
    async prepare(target, files, ctx) {
      const known = parse(target)
      // the post is out already: nothing to prepare, and the ids that say so are never dropped
      if (known?.postId != null)
        return {
          outcome: 'done',
          metaIds: known,
          externalPostId: null,
          permalink: null,
          ...stepUsage(NO_USAGE),
        }
      if ((known === null && hasPostId(target.metaIds)) || known?.publishingAt != null)
        throw lostAnswer()
      const ids = known === null || expired(known) ? freshIds(clock.now()) : known
      if (ids !== known) await ctx.saveIds(ids)
      return fetching(fetchedKind(files), () => prepareRound(target, files, ctx, ids))
    },

    async publish(target, files, ctx) {
      const known = parse(target)
      // published already: never twice (§9.5)
      if (target.externalPostId !== null || (known?.postId ?? null) !== null)
        return {
          outcome: 'done',
          metaIds: known ?? target.metaIds ?? {},
          externalPostId: target.externalPostId ?? known?.postId ?? null,
          permalink: null,
          ...stepUsage(NO_USAGE),
        }
      if ((known === null && hasPostId(target.metaIds)) || known?.publishingAt != null)
        throw lostAnswer()
      const shape = shapeOf(target, files, known)
      const oneCall = shape === 'photo' || shape === 'video'
      const again = (): StepResult => ({
        outcome: 'expired',
        metaIds: freshIds(clock.now()),
        ...stepUsage(NO_USAGE),
      })
      // what prepare left is missing or too old: prepare again (the files are fetched again)
      if (!oneCall && (known === null || expired(known))) return again()
      const ids = known ?? freshIds(clock.now())
      // every file of the post is on Meta, never a part of them (a prepare stopped halfway)
      const photosNeeded = shape === 'photo_story' ? 1 : files.items.length
      const prepared =
        oneCall ||
        ((shape === 'multi_photo' || shape === 'photo_story') &&
          ids.photos.length === photosNeeded) ||
        ((shape === 'reel' || shape === 'video_story') && ids.video?.uploaded === true)
      if (!prepared) return again()

      const page = pageOf(target)
      const credentials = await pageCredentials(target, ctx.signal)
      // from here a worker that stops leaves a mark: the next run searches, never publishes
      ids.publishingAt = clock.now().toISOString()
      await ctx.saveIds(ids)
      let out: { id: string | null; usage: MetaUsage }
      try {
        out = await publishCall(credentials, page, target, files, shape, ids, ctx.signal)
      } catch (err) {
        if (!(err instanceof MetaError)) throw lostAnswer()
        const e = publishCallError(err, clock.now())
        if (e.kind === 'uncertain') throw e
        // Meta said it did nothing: the mark goes, so the step can be tried again
        ids.publishingAt = null
        try {
          await ctx.saveIds(ids)
        } catch {
          throw lostAnswer()
        }
        throw withUnreachable(e, fetchedKind(files))
      }
      // Meta said yes without the id: the post is out, only the search can name it
      if (out.id === null) throw lostAnswer()
      ids.postId = out.id
      try {
        await ctx.saveIds(ids)
      } catch {
        // the post is out: the result carries the ids, the worker saves them with the outcome
      }
      // the reel is out: its cover waits for Meta to process it, and goes with the
      // verification (review R5), so this step at the post's minute makes no call more
      if (shape === 'reel' && files.cover !== null && 'read' in files.cover) {
        ids.cover = hasCoverPermissions(target.account.scopes) ? 'pending' : 'no_permission'
        try {
          await ctx.saveIds(ids)
        } catch {
          // carried by the result as above
        }
      }
      return {
        outcome: 'done',
        metaIds: ids,
        externalPostId: out.id,
        permalink: null,
        ...stepUsage(out.usage),
      }
    },

    // a new round: the mark of the lost call would make every preparation uncertain, and what
    // the old round left (photos, an upload) is never thrown away, it may be the post itself
    idsAfterNotFound: () => null,

    async discard(target, signal) {
      const ids = parse(target)
      if (ids === null || ids.postId !== null || target.externalPostId !== null) return
      // maybe published: what it used may be the post itself
      if (ids.publishingAt !== null) throw lostAnswer()
      const objects = [...ids.photos, ...(ids.video === null ? [] : [ids.video.id])]
      if (objects.length === 0) return
      const credentials = await pageCredentials(target, signal)
      for (const id of objects) {
        try {
          await client.deleteObject(credentials, id, signal)
        } catch (err) {
          // gone already (Meta dropped it after a day): thrown away all the same
          if (err instanceof MetaError && err.reason === 'not_found_or_forbidden') continue
          if (err instanceof MetaError)
            throw publishErrorOf(err, clock.now(), { uncertainAs: 'transient' })
          throw err
        }
      }
    },

    async findPublished(target, since, signal, exclude = []) {
      const ids = parse(target)
      const shape = shapeOf(target, null, ids)
      const credentials = await pageCredentials(target, signal)
      const found = await candidates(credentials, target, shape, signal)
      const from = since.getTime() - CLOCK_SKEW_MS
      const to = since.getTime() + FIND_WINDOW_MS
      const caption = normalizeCaption(target.caption)
      const story = shape === 'photo_story' || shape === 'video_story'
      const others = new Set(exclude)
      // the reel's own upload session: it is that reel, whatever its text
      const own = ids?.video == null ? undefined : found.find((p) => p.id === ids.video?.id)
      const fits = found.filter((p) => {
        const at = p.createdAt?.getTime()
        if (at === undefined || !Number.isFinite(at) || at < from || at > to) return false
        if (others.has(p.id)) return false
        return story || normalizeCaption(p.message ?? '') === caption
      })
      // two that fit (stories have no text, a twin post of the Page): not sure, a person looks
      const match = own ?? (fits.length === 1 ? fits[0] : undefined)
      if (match === undefined) return null
      return {
        externalPostId: match.id,
        permalink: safePermalink(match.permalink),
        // the reel's own upload may come without a time: it went out within the step
        publishedAt: match.createdAt ?? clock.now(),
      } satisfies FoundPost
    },

    async stillThere(account, posts, signal) {
      const page = pageOf(account)
      const credentials = await pageCredentials(account, signal)
      const there: string[] = []
      const gone: string[] = []
      let usage = NO_USAGE
      for (const edge of ['published_posts', 'video_reels', 'videos'] as const) {
        const ofEdge = posts.filter(
          (p) => edgeOf(p.type !== 'reel' ? 'photo' : p.asVideo ? 'video' : 'reel') === edge,
        )
        if (ofEdge.length === 0) continue
        const look = await before(async () => {
          const { usage, ...data } = await lookForPosts(
            readsOf(credentials, page, edge, signal),
            ofEdge,
          )
          return { data, usage }
        })
        there.push(...look.data.there)
        gone.push(...look.data.gone)
        usage = look.usage
      }
      return { there, gone, ...stepUsage(usage) }
    },

    async verify(target, signal, ctx): Promise<VerifyResult> {
      const ids = parse(target)
      const held = ctx?.lastRound === true && ids?.cover === 'pending' ? ids.coverHeld : null
      if (held === null) return verifyNow(target, signal, ctx)
      // the last round of a reel held only for its cover: confirmed, never a problem for it
      const confirmHeld = (usage: VerifyResult): VerifyResult => ({
        ...usage,
        outcome: 'confirmed',
        permalink: held.permalink,
        metaIds: { ...ids, cover: 'failed', coverHeld: null },
      })
      try {
        const result = await verifyNow(target, signal, ctx)
        return result.outcome === 'pending' ? confirmHeld(result) : result
      } catch (err) {
        if (!(err instanceof PublishError)) throw err
        return confirmHeld({ outcome: 'pending', ...stepUsage(NO_USAGE) })
      }
    },
  }

  async function verifyNow(
    target: PublishTarget,
    signal: AbortSignal,
    ctx: VerifyContext | undefined,
  ): Promise<VerifyResult> {
    const postId = target.externalPostId
    if (postId === null) return { outcome: 'problem', reason: 'not_found', ...stepUsage(NO_USAGE) }
    const ids = parse(target)
    const shape = shapeOf(target, null, ids)
    // only the rounds of the verification settle the cover: the search just reads
    const coverIds = ctx !== undefined && ids?.cover === 'pending' ? ids : null
    const coverFailed = coverIds === null ? {} : { metaIds: { ...coverIds, cover: 'failed' } }
    const credentials = await pageCredentials(target, signal)
    try {
      if (shape === 'photo_story' || shape === 'video_story') {
        // a story is checked by its id among the Page's stories (§9.6): it expires in a day
        const read = await client.listPageStories(credentials, pageOf(target), FIND_LIMIT, signal)
        const usage = stepUsage(read.usage)
        const story = read.data.find((s) => s.postId === postId)
        if (story === undefined) {
          const video = shape === 'video_story' ? ids?.video : null
          // a video story is listed once processed: its video still there is not a post taken off
          return video
            ? await unlistedVideo(credentials, video.id, signal)
            : { outcome: 'gone', ...usage }
        }
        return { outcome: 'confirmed', permalink: safePermalink(story.permalink), ...usage }
      }
      if (shape === 'reel' || shape === 'video') {
        const read = await client.getFacebookVideo(credentials, postId, signal)
        const usage = stepUsage(read.usage)
        const v = read.data
        if (
          v.videoStatus === 'error' ||
          v.videoStatus === 'expired' ||
          v.uploadingStatus === 'error' ||
          v.processingStatus === 'error' ||
          v.publishingStatus === 'error'
        )
          return { outcome: 'problem', reason: 'failed', ...usage, ...coverFailed }
        // processing and publishing both done (§9.6): `published` alone may come first
        const out =
          v.videoStatus === 'ready' &&
          v.processingStatus !== 'in_progress' &&
          (v.publishStatus === 'published' || v.publishingStatus === 'complete')
        // still processing: no cover call, Meta would refuse it; none waits past the last round
        if (!out)
          return { outcome: 'pending', ...usage, ...(ctx?.lastRound === true ? coverFailed : {}) }
        const permalink = safePermalink(v.permalink)
        if (coverIds === null || ctx === undefined)
          return { outcome: 'confirmed', permalink, ...usage }
        const cover = await sendCover(credentials, target, postId, coverIds, ctx, signal)
        const sent = {
          metaIds: cover.ids,
          ...(cover.usage === null ? usage : stepUsage(cover.usage)),
        }
        // refused once: the reel waits one more round for its cover, then is confirmed anyway
        return cover.ids.cover === 'pending'
          ? { outcome: 'pending', ...sent, metaIds: { ...cover.ids, coverHeld: { permalink } } }
          : { outcome: 'confirmed', permalink, ...sent, metaIds: { ...cover.ids, coverHeld: null } }
      }
      const read = await client.getFacebookPost(credentials, postId, signal)
      const usage = stepUsage(read.usage)
      const permalink = safePermalink(read.data.permalink)
      if (read.data.isPublished === false || permalink === null)
        return { outcome: 'pending', ...usage }
      return { outcome: 'confirmed', permalink, ...usage }
    } catch (err) {
      if (maybeGone(err) && shape !== 'photo_story' && shape !== 'video_story') {
        const reads = readsOf(credentials, pageOf(target), edgeOf(shape), signal)
        const look = await before(async () => {
          const { usage, ...data } = await lookForPosts(reads, [{ externalPostId: postId }])
          return { data, usage }
        })
        const usage = stepUsage(look.usage)
        // taken off is told only at the second look: until the last one the cover may still go up
        if (look.data.gone.includes(postId))
          return { outcome: 'gone', ...usage, ...(ctx?.lastRound === true ? coverFailed : {}) }
        if (look.data.there.includes(postId)) return { outcome: 'pending', ...usage }
        // whether it is there could not be told: the refusal stands, a round without an answer
        throw publishErrorOf(err as MetaError, clock.now(), { uncertainAs: 'transient' })
      }
      if (err instanceof MetaError)
        throw publishErrorOf(err, clock.now(), { uncertainAs: 'transient' })
      throw err
    }
  }

  /** A video story not among the Page's stories: what its video says. */
  async function unlistedVideo(
    credentials: MetaTokenCredentials,
    videoId: string,
    signal: AbortSignal,
  ): Promise<VerifyResult> {
    try {
      const { data, usage } = await client.getFacebookVideo(credentials, videoId, signal)
      return data.videoStatus === 'error' || data.videoStatus === 'expired'
        ? { outcome: 'problem', reason: 'failed', ...stepUsage(usage) }
        : { outcome: 'pending', ...stepUsage(usage) }
    } catch (err) {
      if (maybeGone(err)) return { outcome: 'gone', ...stepUsage(NO_USAGE) }
      throw err
    }
  }

  /**
   * The cover of a reel Meta has processed (`/{video-id}/thumbnails`, D-120.9, review R5): only
   * with the two permissions the last check read, the image read from the storage only now.
   * Any failure is told on the outcome, never thrown; one refused is `pending` again while a
   * try and a round are left.
   */
  async function sendCover(
    credentials: MetaTokenCredentials,
    target: PublishTarget,
    videoId: string,
    ids: FacebookIds,
    ctx: VerifyContext,
    signal: AbortSignal,
  ): Promise<{ ids: FacebookIds; usage: MetaUsage | null }> {
    const coverTries = ids.coverTries + 1
    const settled = (cover: NonNullable<FacebookIds['cover']>, usage: MetaUsage | null = null) => ({
      ids: { ...ids, cover, coverTries },
      usage,
    })
    // taken away since the publication (the daily check): no call Meta would refuse
    if (!hasCoverPermissions(target.account.scopes)) return settled('no_permission')
    let image: CoverImage | null
    try {
      image = await ctx.readCover()
    } catch {
      // the database or the disk out of reach for a moment: as a refusal
      return settled(retryOrFailed(coverTries, ctx))
    }
    // the copy is gone: it will not come back at the next round
    if (image === null) return settled('failed')
    try {
      const sent = await client.uploadVideoThumbnail(credentials, videoId, image, signal)
      if (sent.data.success) return settled('done', sent.usage)
      return settled(retryOrFailed(coverTries, ctx), sent.usage)
    } catch (err) {
      const usage = err instanceof MetaError ? (err.usage ?? null) : null
      // a permission taken away since the last check
      if (err instanceof MetaError && err.reason === 'permission_missing')
        return settled('no_permission', usage)
      return settled(retryOrFailed(coverTries, ctx), usage)
    }
  }

  /** The call that publishes, by shape; `id` null when Meta said yes without one. */
  async function publishCall(
    credentials: MetaTokenCredentials,
    page: string,
    target: PublishTarget,
    files: PublishFiles,
    shape: Shape,
    ids: FacebookIds,
    signal: AbortSignal,
  ): Promise<{ id: string | null; usage: MetaUsage }> {
    const [file] = files.items
    switch (shape) {
      case 'photo': {
        if (file?.kind !== 'image') throw new Error('a photo needs its image')
        // `caption`: the reference calls `message` deprecated for photos
        const made = await client.createPagePhoto(
          credentials,
          page,
          { url: file.url, ...optionalText('caption', target.caption) },
          signal,
        )
        // the post is what the panel links and checks; the photo id only if Meta gave no post
        return { id: made.data.postId ?? made.data.id, usage: made.usage }
      }
      case 'multi_photo': {
        const attached = Object.fromEntries(
          ids.photos.map((id, i) => [
            `attached_media[${String(i)}]`,
            JSON.stringify({ media_fbid: id }),
          ]),
        )
        const made = await client.createPageFeedPost(
          credentials,
          page,
          { ...optionalText('message', target.caption), ...attached },
          signal,
        )
        return { id: made.data.id, usage: made.usage }
      }
      case 'photo_story': {
        const [photo] = ids.photos
        if (photo === undefined) throw new Error('a photo story needs its photo')
        const made = await client.createPagePhotoStory(credentials, page, photo, signal)
        return { id: made.data.success ? made.data.postId : null, usage: made.usage }
      }
      case 'reel':
      case 'video_story': {
        const video = ids.video
        if (video === null) throw new Error('a reel needs its upload')
        const made = await client.finishPageVideoUpload(
          credentials,
          page,
          shape === 'reel' ? 'video_reels' : 'video_stories',
          shape === 'reel'
            ? {
                video_id: video.id,
                video_state: 'PUBLISHED',
                ...optionalText('description', target.caption),
              }
            : { video_id: video.id },
          signal,
        )
        if (!made.data.success) return { id: null, usage: made.usage }
        // a reel is checked by its video (§9.6); a story by its post
        return { id: shape === 'reel' ? video.id : made.data.postId, usage: made.usage }
      }
      case 'video': {
        if (file?.kind !== 'video') throw new Error('a video needs its file')
        const made = await client.createPageVideo(
          credentials,
          page,
          { file_url: file.url, ...optionalText('description', target.caption) },
          signal,
        )
        return { id: made.data.id, usage: made.usage }
      }
    }
  }
}
