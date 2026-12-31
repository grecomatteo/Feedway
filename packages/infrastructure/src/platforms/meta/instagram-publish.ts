import {
  PublishError,
  type CollaboratorsRead,
  type FoundPost,
  type PlatformPublisher,
  type PublishFile,
  type PublishFiles,
  type PublishTarget,
  type StepContext,
  type StepResult,
  type VerifyResult,
} from '@app/application'
import type { MetaUsage } from '@app/domain/platforms/meta'
import { z } from 'zod'
import { MetaError } from './errors.js'
import type {
  MetaContainerStatus,
  MetaInstagramMedia,
  MetaTokenCredentials,
} from './graph-client.js'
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

// Instagram's content publishing (spec §8.5, plan 07 Task 4): containers, then `media_publish`.
// Written from Meta's guide and reference; not verified on the real Graph API
// (docs/platforms/meta.md §Pubblicazione).

/** A container is gone after 24 hours (§8.7). */
const CONTAINER_LIFETIME_MS = 24 * 3_600_000
/** Its state is read at most once a minute (§8.7). */
const STATUS_INTERVAL_MS = 60_000
/** The uncertain search reads this many latest posts (Scelta 7). */
const FIND_LIMIT = 25
/** When the quota's window cannot be read from the account's posts. */
const QUOTA_FALLBACK_MS = 3_600_000

/** Meta's ids are digits; `dry-run-…` in `META_MODE=dry-run`. Never a dot, a slash or a comma. */
const metaId = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/)
const containerSchema = z.object({
  id: metaId,
  finished: z.boolean(),
  /** it ended in `ERROR`: made again in its place, the others are kept */
  failed: z.boolean().optional(),
  /**
   * A video sent as bytes (ADR 030); missing: Meta fetches it from its address. `tried`: a
   * sending began, so Meta is asked first how much it has; `sent`: it has it all; `unsure`: Meta
   * could not process it but may have it, so it counts as failed only once the container says no.
   */
  upload: z
    .object({
      uri: z.string(),
      tried: z.boolean(),
      sent: z.boolean(),
      unsure: z.boolean().optional(),
    })
    .optional(),
})
type Container = z.infer<typeof containerSchema>

/** What `post_targets.meta_ids` holds for an Instagram destination. */
const idsSchema = z.object({
  platform: z.literal('instagram'),
  /** When the first container of this round was made: the round expires 24 hours later. */
  createdAt: z.iso.datetime(),
  children: z.array(containerSchema),
  container: containerSchema.nullable(),
  /** The last read of each container's state. */
  checkedAt: z.record(z.string(), z.iso.datetime()),
  mediaId: metaId.nullable(),
  /** This round's next videos go by their address: Meta did not take their bytes (ADR 030). */
  videosByUrl: z.boolean().optional(),
  /** The sendings of this round that failed, up to `UPLOAD_TRIES`. */
  uploadFailures: z.number().int().nonnegative().optional(),
  /**
   * The containers that took bytes and ended in `ERROR`: with one, the videos stay on their
   * address (a bad video would otherwise be sent again whole at every attempt).
   */
  bytesFailed: z.number().int().nonnegative().optional(),
  /**
   * The collaborators sent with the container that carries them (D-125, `sentCollaboratorsOf`);
   * `dropped`: Meta refused them, the container was made again without.
   */
  collaborators: z
    .object({
      names: z.array(z.string()),
      dropped: z.object({ platformCode: z.string().nullable() }).nullable(),
    })
    .optional(),
})
type InstagramIds = z.infer<typeof idsSchema>

const freshIds = (now: Date): InstagramIds => ({
  platform: 'instagram',
  createdAt: now.toISOString(),
  children: [],
  container: null,
  checkedAt: {},
  mediaId: null,
})

/** Back to the start of a round: the containers expired (or never finished). */
class ContainersGone extends Error {}

/** Instagram's subcodes for a file it could not fetch from its URL, or not in time (D-131.2). */
const MEDIA_UNREACHABLE_SUBCODES = new Set(['2207052', '2207003'])
/**
 * What a video's container ended with while the files' host was down (reel of 29/12/2026, taken
 * once the host was back). Meta does not document it: it may also be the file.
 */
const MAYBE_UNREACHABLE_SUBCODE = '2207077'

/** A container in `ERROR` never leaves it and was never published: another is made. */
class ContainerFailed extends Error {
  constructor(readonly platformCode: string | null) {
    super('the container failed')
  }
}

/** A container ended in `ERROR` with a video's bytes: the video goes by its address, in a new step. */
class BytesGivenUp extends Error {}

const maybeUnreachable = (platformCode: string | null) =>
  platformCode === MAYBE_UNREACHABLE_SUBCODE ||
  (platformCode !== null && MEDIA_UNREACHABLE_SUBCODES.has(platformCode))

/** `fetched`: Meta downloads a file for this container; false: it had every byte already. */
function containerError(platformCode: string | null, fetched: boolean): PublishError {
  const maybeFile = platformCode === MAYBE_UNREACHABLE_SUBCODE
  // Meta could not download the video (Feedway's public host down for a moment): the file may
  // be right, the round starts again at the next attempt (D-131.2)
  const unreachable = maybeUnreachable(platformCode)
  // nothing to reach: the video itself, tried again because Meta does not document the code
  if (unreachable && !fetched)
    return new PublishError({ kind: 'transient', code: 'media_rejected', platformCode })
  return unreachable
    ? new PublishError({ kind: 'transient', code: 'media_unreachable', platformCode, maybeFile })
    : new PublishError({ kind: 'permanent', code: 'media_rejected', platformCode })
}

const productOf = (target: PublishTarget) =>
  target.type === 'reel' ? 'REELS' : target.type === 'story' ? 'STORY' : 'FEED'

/** The published media is of the destination's type (§9.6); a field Meta left out passes. */
function typeMatches(target: PublishTarget, media: MetaInstagramMedia): boolean {
  const product = media.mediaProductType
  return (
    (product === null || product === productOf(target)) &&
    (target.type !== 'carousel' || media.mediaType === 'CAROUSEL_ALBUM') &&
    (target.type !== 'photo' || media.mediaType === null || media.mediaType === 'IMAGE')
  )
}

/** Only Instagram's own https links are kept: the panel shows them as links. */
function safePermalink(value: string | null): string | null {
  if (value === null) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && /^(www\.)?instagram\.com$/.test(url.hostname)
      ? url.toString()
      : null
  } catch {
    return null
  }
}

/** Saved ids that do not read as ours but say a post came out: never start again from them. */
const hasMediaId = (ids: unknown) =>
  typeof ids === 'object' &&
  ids !== null &&
  typeof (ids as { mediaId?: unknown }).mediaId === 'string'

/** Meta's `invite_status`; anything else reads as still waiting. */
/** Meta's documentation writes `Accepted` and `Pending`: the case is not verified. */
const statusOf = (raw: string | null) => {
  const status = raw?.toLowerCase()
  return status === 'accepted' ? 'accepted' : status === 'declined' ? 'declined' : 'pending'
}

/** The search starts a little before the step: the two clocks may not agree (Scelta 7). */
const CLOCK_SKEW_MS = 2 * 60_000

/** A reel's cover is an image Meta fetches, unless it is a frame of the video. */
const coverUrlOf = (target: PublishTarget, files: PublishFiles): string | null =>
  target.type === 'reel' && files.cover !== null && 'url' in files.cover ? files.cover.url : null

/** Meta did not take the bytes of a video at all, for a reason that may not hold for its address. */
const refusedBytes = (err: unknown): boolean =>
  err instanceof PublishError &&
  err.kind === 'permanent' &&
  (err.code === 'permission_missing' || err.code === 'meta_error')

/** The files the container of a post asks Meta to fetch, when they are all of one kind. */
function fetchedKind(
  target: PublishTarget,
  files: PublishFiles,
  ids: InstagramIds,
): PublishFile['kind'] | null {
  const byUrl = (i: number) => {
    const container = target.type === 'carousel' ? ids.children[i] : ids.container
    return container == null ? ids.videosByUrl === true : container.upload === undefined
  }
  // a video sent as bytes is not fetched
  const fetched = files.items.filter((f, i) => f.kind === 'image' || byUrl(i))
  const kinds = new Set(fetched.map((f) => f.kind))
  // the cover of a reel is fetched with its video
  if (coverUrlOf(target, files) !== null) kinds.add('image')
  const [kind] = kinds
  return kinds.size === 1 ? (kind ?? null) : null
}

export function createInstagramPublisher(deps: MetaPublisherDeps): PlatformPublisher {
  const { client, clock } = deps

  const parse = (target: PublishTarget): InstagramIds | null => {
    const parsed = idsSchema.safeParse(target.metaIds)
    return parsed.success ? parsed.data : null
  }
  const expired = (ids: InstagramIds) =>
    clock.now().getTime() - new Date(ids.createdAt).getTime() >= CONTAINER_LIFETIME_MS

  /** `bytes`: a video is sent after, instead of fetched from its address. */
  function fileParams(file: PublishFile, bytes: boolean): Record<string, string> {
    if (file.kind === 'image') return { image_url: file.url }
    return bytes ? { upload_type: 'resumable' } : { video_url: file.url }
  }

  function containerParams(
    target: PublishTarget,
    files: PublishFiles,
    bytes: boolean,
  ): Record<string, string> {
    const caption = target.caption === '' ? {} : { caption: target.caption }
    const [first] = files.items
    if (first === undefined) throw new Error('a destination without files cannot be prepared')
    switch (target.type) {
      case 'photo':
        return { image_url: first.url, ...caption }
      case 'story':
        return { media_type: 'STORIES', ...fileParams(first, bytes) }
      case 'reel': {
        const cover =
          files.cover === null
            ? {}
            : 'url' in files.cover
              ? { cover_url: files.cover.url }
              : { thumb_offset: String(files.cover.offsetMs) }
        return {
          media_type: 'REELS',
          ...fileParams(first, bytes),
          share_to_feed: String(target.shareToFeed),
          ...cover,
          ...caption,
        }
      }
      case 'carousel':
        throw new Error('a carousel is made of children')
    }
  }

  /**
   * Reads a container's state once if a minute passed since the last read. `null`: too early.
   * `ContainersGone` when it expired; `ContainerFailed` when Meta could not process it.
   */
  async function readStatus(
    credentials: MetaTokenCredentials,
    ids: InstagramIds,
    id: string,
    signal: AbortSignal,
    upload: boolean,
  ): Promise<{
    status: MetaContainerStatus['statusCode']
    uploaded: boolean
    usage: MetaUsage
  } | null> {
    const last = ids.checkedAt[id]
    const now = clock.now()
    if (last !== undefined && now.getTime() - new Date(last).getTime() < STATUS_INTERVAL_MS)
      return null
    const read = await classified(
      clock,
      () => client.getContainerStatus(credentials, id, signal, { upload }),
      { uncertainAs: 'transient' },
    )
    ids.checkedAt[id] = now.toISOString()
    const status = read.data.statusCode
    if (status === 'EXPIRED') throw new ContainersGone()
    // the post is out already (a publish whose answer was lost): never make another one
    if (status === 'PUBLISHED') throw new PublishError({ kind: 'uncertain', code: 'meta_error' })
    if (status === 'ERROR')
      throw new ContainerFailed(read.data.status?.match(/\b2207\d{3}\b/)?.[0] ?? null)
    return { status, uploaded: read.data.uploaded, usage: read.usage }
  }

  const nextRead = (ids: InstagramIds, id: string) =>
    new Date(new Date(ids.checkedAt[id] ?? clock.now()).getTime() + STATUS_INTERVAL_MS)

  async function prepareRound(
    target: PublishTarget,
    files: PublishFiles,
    ctx: StepContext,
    ids: InstagramIds,
  ): Promise<StepResult> {
    const credentials = tokenCredentials(target.credentials)
    const ig = target.account.externalId
    const startedAt = clock.now().getTime()
    let usage: MetaUsage = { app: null, business: [] }
    const create = async (params: Record<string, string>) => {
      const made = await classified(
        clock,
        () => client.createInstagramContainer(credentials, ig, params, ctx.signal),
        // a container that may exist costs nothing: it expires by itself (no post comes out)
        { uncertainAs: 'transient' },
      )
      usage = made.usage
      return made.data
    }
    /**
     * The container that carries the post (a photo, a reel, a carousel's own), with its
     * collaborators. A refusal Meta gives no reason of ours for (a name that does not exist, an
     * account that takes no tags: not verified which code) makes it once more without them, so
     * the post goes out and the outcome says the invitation did not.
     */
    const createMain = async (params: Record<string, string>) => {
      const names = target.collaborators
      if (names.length === 0 || target.type === 'story') return create(params)
      try {
        const made = await create({ ...params, collaborators: JSON.stringify(names) })
        ids.collaborators = { names: [...names], dropped: null }
        return made
      } catch (err) {
        if (!(err instanceof PublishError && err.kind === 'permanent' && err.code === 'meta_error'))
          throw err
        const made = await create(params)
        ids.collaborators = { names: [...names], dropped: { platformCode: err.platformCode } }
        return made
      }
    }
    /**
     * The container of one file. A video's takes its bytes (ADR 030), unless Meta refuses them
     * here or refused them before: then it is made, in the same step, with its address.
     */
    const createFor = async (
      file: PublishFile | undefined,
      make: (bytes: boolean) => ReturnType<typeof create>,
    ): Promise<Container> => {
      if (file?.kind === 'video' && ids.videosByUrl !== true) {
        try {
          const { id, uploadUri: uri } = await make(true)
          if (uri !== null)
            return { id, finished: false, upload: { uri, tried: false, sent: false } }
        } catch (err) {
          if (!refusedBytes(err)) throw err
        }
        ids.videosByUrl = true
      }
      return { id: (await make(false)).id, finished: false }
    }
    const waitUntil = (retryAt: Date): StepResult => ({
      outcome: 'wait',
      reason: 'processing',
      metaIds: ids,
      retryAt,
      ...stepUsage(usage),
    })
    const wait = (id: string) => waitUntil(nextRead(ids, id))
    /** From now this round's videos go by their address; also the ones still to send. */
    const byAddress = async () => {
      ids.videosByUrl = true
      delete ids.uploadFailures
      // each of the others would use up the attempts of the post
      for (const child of ids.children) if (child.upload?.sent === false) child.failed = true
      await ctx.saveIds(ids)
    }
    /** true: finished; false: still working, wait for the next read. */
    const finish = async (container: Container) => {
      if (container.finished) return true
      let read: Awaited<ReturnType<typeof readStatus>>
      try {
        const upload = container.upload !== undefined
        read = await readStatus(credentials, ids, container.id, ctx.signal, upload)
      } catch (err) {
        if (!(err instanceof ContainerFailed)) throw err
        // the failed container expires by itself, no post comes out: read again (a «Riprova»), it
        // would only fail again. A carousel's file is made
        // again alone: tried for hours, the good ones would use up Meta's 400 containers a day.
        // When the main one failed any file may be the cause: all of them are made again
        const main = container === ids.container
        if (container.upload !== undefined) {
          const before = ids.bytesFailed ?? 0
          ids.bytesFailed = before + 1
          // the cover, which Meta fetches, may be the cause: first from its other address
          if (
            coverUrlOf(target, files) !== null &&
            maybeUnreachable(err.platformCode) &&
            before === 0
          ) {
            await ctx.saveIds({ ...freshIds(clock.now()), bytesFailed: ids.bytesFailed })
            throw containerError(err.platformCode, true)
          }
          // whatever the reason, Meta did not make a video of these bytes: its address may do
          if (main) ids.container = null
          else container.failed = true
          await byAddress()
          throw new BytesGivenUp()
        }
        // Meta did not reach the video: its bytes are tried again, if they never failed there
        const stay = ids.bytesFailed !== undefined
        if (main)
          await ctx.saveIds({
            ...freshIds(clock.now()),
            ...(stay && { bytesFailed: ids.bytesFailed, videosByUrl: true }),
          })
        else {
          container.failed = true
          if (!stay) delete ids.videosByUrl
          await ctx.saveIds(ids)
        }
        // a carousel's own container fetches nothing: only its files do
        const fetched =
          target.type !== 'carousel' || !main || ids.children.some((c) => c.upload === undefined)
        throw containerError(err.platformCode, fetched)
      }
      if (read === null) return false
      usage = read.usage
      container.finished = read.status === 'FINISHED'
      if (container.upload !== undefined && (container.finished || read.uploaded))
        container.upload.sent = true
      await ctx.saveIds(ids)
      return container.finished
    }
    /** Its bytes do not go: another container, which fetches the video from its address. */
    const giveUp = async (container: Container) => {
      // the old one expires by itself
      if (container === ids.container) ids.container = null
      await byAddress()
      return waitUntil(clock.now())
    }
    /**
     * The bytes of a video to its container; null: Meta has them, or fetches the video itself.
     * Otherwise the step ends here, and a new one goes on.
     */
    const send = async (
      container: Container,
      file: PublishFile | undefined,
    ): Promise<StepResult | null> => {
      const { upload } = container
      if (upload === undefined || upload.sent || file?.kind !== 'video') return null
      // the last sending may have arrived whole, and only its answer was lost
      if (upload.tried) {
        const before = ids.checkedAt[container.id]
        if ((await finish(container)) || container.upload?.sent === true) return null
        // read less than a minute ago: not known, and never sent over what may be there
        if (ids.checkedAt[container.id] === before) return wait(container.id)
        if (upload.unsure === true) {
          delete upload.unsure
          ids.uploadFailures = (ids.uploadFailures ?? 0) + 1
          if (ids.uploadFailures >= UPLOAD_TRIES) return giveUp(container)
          await ctx.saveIds(ids)
        }
      }
      if (clock.now().getTime() - startedAt > UPLOAD_START_WITHIN_MS) return waitUntil(clock.now())
      upload.tried = true
      await ctx.saveIds(ids)
      const result = await sendVideo(clock, file, ctx.signal, (video) =>
        client.uploadVideo(credentials, { uploadUri: upload.uri }, video, ctx.signal),
      )
      if (result.outcome === 'sent') {
        upload.sent = true
        await ctx.saveIds(ids)
        return null
      }
      if (result.outcome === 'failed' && result.mayBeThere) {
        upload.unsure = true
        await ctx.saveIds(ids)
        if ((await finish(container)) || container.upload?.sent === true) return null
        return wait(container.id)
      }
      ids.uploadFailures = (ids.uploadFailures ?? 0) + 1
      if (result.outcome === 'failed' && ids.uploadFailures < UPLOAD_TRIES) {
        await ctx.saveIds(ids)
        throw result.error
      }
      return giveUp(container)
    }

    if (target.type === 'carousel') {
      for (const [i, file] of files.items.entries()) {
        const made = ids.children[i]
        if (made !== undefined && made.failed !== true) continue
        const child = await fetching(file.kind, () =>
          createFor(file, (bytes) =>
            create({
              is_carousel_item: 'true',
              ...(file.kind === 'video' ? { media_type: 'VIDEO' } : {}),
              ...fileParams(file, bytes),
            }),
          ),
        )
        // an image is ready at once; a video is read before the carousel is made
        ids.children[i] = file.kind === 'image' ? { ...child, finished: true } : child
        await ctx.saveIds(ids)
      }
      for (const [i, child] of ids.children.entries()) {
        const later = await send(child, files.items[i])
        if (later !== null) return later
      }
      let failed: PublishError | null = null
      for (const [i, child] of ids.children.entries()) {
        try {
          const finished = await fetching(files.items[i]?.kind ?? null, () => finish(child))
          if (!finished && failed === null) return wait(child.id)
        } catch (err) {
          if (!(err instanceof PublishError && child.failed === true && err.kind === 'transient'))
            throw err
          // the others are read too: all the failed ones are made again together, next round
          failed ??= err
        }
      }
      if (failed !== null) throw failed
      if (ids.container === null) {
        const { id } = await createMain({
          media_type: 'CAROUSEL',
          children: ids.children.map((c) => c.id).join(','),
          ...(target.caption === '' ? {} : { caption: target.caption }),
        })
        ids.container = { id, finished: false }
        await ctx.saveIds(ids)
      }
    } else if (ids.container === null) {
      ids.container = await createFor(files.items[0], (bytes) =>
        createMain(containerParams(target, files, bytes)),
      )
      await ctx.saveIds(ids)
    }
    if (target.type !== 'carousel') {
      const later = await send(ids.container, files.items[0])
      if (later !== null) return later
    }
    if (!(await finish(ids.container))) return wait(ids.container.id)
    return {
      outcome: 'done',
      metaIds: ids,
      externalPostId: null,
      permalink: null,
      ...stepUsage(usage),
    }
  }

  /**
   * The finished container of an old round was never published (review R15). Published: the
   * post is out and only a person can tell where, so the destination fails with the reason that
   * says to look at the profile; a container Meta no longer has is gone, a new round starts.
   */
  async function assertNotPublished(
    credentials: MetaTokenCredentials,
    ids: InstagramIds,
    signal: AbortSignal,
  ): Promise<void> {
    const old = ids.container
    if (old === null || !old.finished) return
    let status: MetaContainerStatus['statusCode']
    try {
      status = (await client.getContainerStatus(credentials, old.id, signal)).data.statusCode
    } catch (err) {
      if (err instanceof MetaError && err.reason === 'not_found_or_forbidden') return
      if (err instanceof MetaError)
        throw publishErrorOf(err, clock.now(), { uncertainAs: 'transient' })
      throw err
    }
    if (status === 'PUBLISHED')
      throw new PublishError({ kind: 'permanent', code: 'uncertain_not_found' })
  }

  /** When a slot frees up: the oldest post of the window leaves it (Meta does not say). */
  async function quotaFreesAt(
    credentials: MetaTokenCredentials,
    target: PublishTarget,
    windowSeconds: number,
    signal: AbortSignal,
  ): Promise<Date> {
    const now = clock.now().getTime()
    const fallback = new Date(now + QUOTA_FALLBACK_MS)
    try {
      const recent = await client.listInstagramMedia(
        credentials,
        target.account.externalId,
        { edge: 'media', limit: 50 },
        signal,
      )
      const times = recent.data
        .map((m) => m.timestamp?.getTime())
        .filter((t): t is number => t !== undefined && t > now - windowSeconds * 1000)
      if (times.length === 0) return fallback
      return new Date(Math.max(Math.min(...times) + windowSeconds * 1000, now + STATUS_INTERVAL_MS))
    } catch (err) {
      if (err instanceof MetaError) return fallback
      throw err
    }
  }

  /** The account's posts (its stories, for a story), to tell one taken off (§9.6). */
  const readsOf = (
    target: Pick<PublishTarget, 'account' | 'credentials'>,
    edge: 'media' | 'stories',
    signal: AbortSignal,
  ): PostReads => {
    const credentials = tokenCredentials(target.credentials)
    return {
      async list(limit) {
        const { externalId } = target.account
        const read = await client.listInstagramMedia(
          credentials,
          externalId,
          { edge, limit },
          signal,
        )
        return { data: read.data.map((m) => m.id), usage: read.usage }
      },
      read: (id) => client.getInstagramMedia(credentials, id, signal),
    }
  }

  return {
    async prepare(target, files, ctx) {
      const known = parse(target)
      // the post is out already: nothing to prepare, and the ids that say so are never dropped
      if (known?.mediaId != null)
        return {
          outcome: 'done',
          metaIds: known,
          externalPostId: null,
          permalink: null,
          ...stepUsage({ app: null, business: [] }),
        }
      if (known === null && hasMediaId(target.metaIds))
        throw new PublishError({ kind: 'uncertain', code: 'meta_error' })
      // a round gone past its 24 hours (a «Riprova» the day after an uncertain call): its
      // container is read first, as `publish` does, never made again over a post that is out
      if (known !== null && expired(known))
        await assertNotPublished(tokenCredentials(target.credentials), known, ctx.signal)
      const round = async (of: InstagramIds): Promise<StepResult> => {
        try {
          return await prepareRound(target, files, ctx, of)
        } catch (err) {
          if (!(err instanceof BytesGivenUp)) throw err
          return {
            outcome: 'wait',
            reason: 'processing',
            metaIds: of,
            retryAt: clock.now(),
            ...stepUsage({ app: null, business: [] }),
          }
        }
      }
      let ids = known === null || expired(known) ? freshIds(clock.now()) : known
      if (ids !== known) await ctx.saveIds(ids)
      try {
        return await round(ids)
      } catch (err) {
        if (!(err instanceof ContainersGone))
          throw withUnreachable(err, fetchedKind(target, files, ids))
      }
      // expired while waiting: one new round from the start (§9.5), then the worker waits
      ids = freshIds(clock.now())
      await ctx.saveIds(ids)
      try {
        return await round(ids)
      } catch (err) {
        if (err instanceof ContainersGone)
          throw new PublishError({ kind: 'transient', code: 'meta_error' })
        throw withUnreachable(err, fetchedKind(target, files, ids))
      }
    },

    async publish(target, _files, ctx) {
      const ids = parse(target)
      const noUsage = stepUsage({ app: null, business: [] })
      // published already: never twice (§9.5)
      if (target.externalPostId !== null || (ids?.mediaId ?? null) !== null)
        return {
          outcome: 'done',
          metaIds: ids ?? {},
          externalPostId: target.externalPostId ?? ids?.mediaId ?? null,
          permalink: null,
          ...noUsage,
        }
      const credentials = tokenCredentials(target.credentials)
      const ig = target.account.externalId
      /**
       * Prepare again, unless the old container says it was published (an answer lost on the
       * way): then the post may be out, and only the search can tell (§9.5).
       */
      const prepareAgain = async (usage: MetaUsage): Promise<StepResult> => {
        const old = ids?.container?.id
        if (old !== undefined) {
          let status: MetaContainerStatus['statusCode']
          try {
            status = (await client.getContainerStatus(credentials, old, ctx.signal)).data.statusCode
          } catch (err) {
            if (err instanceof MetaError)
              throw new PublishError({ kind: 'uncertain', code: 'meta_error' })
            throw err
          }
          if (status === 'PUBLISHED')
            throw new PublishError({ kind: 'uncertain', code: 'meta_error' })
        }
        return { outcome: 'expired', metaIds: freshIds(clock.now()), ...stepUsage(usage) }
      }
      if (ids?.container == null)
        return { outcome: 'expired', metaIds: freshIds(clock.now()), ...noUsage }
      if (!ids.container.finished || expired(ids)) return prepareAgain(noUsage.usage as MetaUsage)
      const limit = await classified(
        clock,
        () => client.getPublishingLimit(credentials, ig, ctx.signal),
        { uncertainAs: 'transient' },
      )
      // the quota as read, with this post once it is out (`account.quota_low`)
      const quota = (published: number) => ({
        used: Math.min(limit.data.quotaTotal, limit.data.quotaUsage + published),
        total: limit.data.quotaTotal,
        windowSeconds: limit.data.quotaDurationSeconds,
      })
      const quotaWait = async (usage: MetaUsage): Promise<StepResult> => ({
        outcome: 'wait',
        reason: 'quota',
        metaIds: ids,
        retryAt: await quotaFreesAt(
          credentials,
          target,
          limit.data.quotaDurationSeconds,
          ctx.signal,
        ),
        ...stepUsage(usage),
        quota: { ...quota(0), used: limit.data.quotaTotal },
      })
      if (limit.data.quotaUsage >= limit.data.quotaTotal) return quotaWait(limit.usage)
      const container = ids.container.id
      try {
        const published = await client.publishInstagramContainer(
          credentials,
          ig,
          container,
          ctx.signal,
        )
        ids.mediaId = published.data.id
        try {
          await ctx.saveIds(ids)
        } catch {
          // the post is out: the result carries the ids, the worker saves them with the outcome
        }
        return {
          outcome: 'done',
          metaIds: ids,
          externalPostId: published.data.id,
          permalink: null,
          ...stepUsage(published.usage),
          quota: quota(1),
        }
      } catch (err) {
        if (!(err instanceof MetaError)) throw err
        if (err.reason === 'container_expired') return prepareAgain(err.usage ?? limit.usage)
        if (err.reason === 'quota_exhausted') return quotaWait(err.usage ?? limit.usage)
        // only a refusal that says Meta did nothing is safe to try again; a server error or an
        // unreadable answer may come after the post went out (D-105.11)
        throw publishCallError(err, clock.now())
      }
    },

    // a container never published expires by itself in 24 hours (plan 07, P2)
    discard: () => Promise.resolve(),

    // the same container: Meta never publishes it twice, a post already out says so (D-112.8)
    idsAfterNotFound: (metaIds) => metaIds,

    async findPublished(target, since, signal, exclude = []) {
      const credentials = tokenCredentials(target.credentials)
      const story = target.type === 'story'
      const found = await classified(
        clock,
        () =>
          client.listInstagramMedia(
            credentials,
            target.account.externalId,
            { edge: story ? 'stories' : 'media', limit: FIND_LIMIT },
            signal,
          ),
        // a failed search is only a search to do again
        { uncertainAs: 'transient' },
      )
      const from = since.getTime() - CLOCK_SKEW_MS
      const to = since.getTime() + FIND_WINDOW_MS
      const caption = normalizeCaption(target.caption)
      const others = new Set(exclude)
      const fits = found.data.filter((m) => {
        const at = m.timestamp?.getTime()
        if (at === undefined || at < from || at > to || !typeMatches(target, m)) return false
        if (others.has(m.id)) return false
        return story || normalizeCaption(m.caption ?? '') === caption
      })
      // two that fit (stories have no text, a twin post of the client): not sure, a person looks
      const [match] = fits
      if (fits.length !== 1 || match?.timestamp == null) return null
      return {
        externalPostId: match.id,
        permalink: safePermalink(match.permalink),
        publishedAt: match.timestamp,
      } satisfies FoundPost
    },

    async readCollaborators(target, signal): Promise<CollaboratorsRead> {
      if (target.externalPostId === null) throw new Error('a post not out has no collaborators')
      const credentials = tokenCredentials(target.credentials)
      const read = await classified(
        clock,
        () => client.getInstagramCollaborators(credentials, target.externalPostId ?? '', signal),
        { uncertainAs: 'transient' },
      )
      return {
        people: read.data.map((c) => ({ username: c.username, status: statusOf(c.inviteStatus) })),
        ...stepUsage(read.usage),
      }
    },

    async stillThere(account, posts, signal) {
      const look = await classified(
        clock,
        () => lookForPosts(readsOf(account, 'media', signal), posts),
        { uncertainAs: 'transient' },
      )
      return { there: look.there, gone: look.gone, ...stepUsage(look.usage) }
    },

    async verify(target, signal): Promise<VerifyResult> {
      if (target.externalPostId === null)
        return {
          outcome: 'problem',
          reason: 'not_found',
          ...stepUsage({ app: null, business: [] }),
        }
      const credentials = tokenCredentials(target.credentials)
      let read
      try {
        read = await client.getInstagramMedia(credentials, target.externalPostId, signal)
      } catch (err) {
        if (maybeGone(err)) {
          const { externalPostId } = target
          const edge = target.type === 'story' ? 'stories' : 'media'
          const look = await classified(
            clock,
            () => lookForPosts(readsOf(target, edge, signal), [{ externalPostId }]),
            { uncertainAs: 'transient' },
          )
          const usage = stepUsage(look.usage)
          if (look.gone.includes(externalPostId)) return { outcome: 'gone', ...usage }
          if (look.there.includes(externalPostId)) return { outcome: 'pending', ...usage }
          // whether it is there could not be told: the refusal stands, as without an answer
        }
        if (err instanceof MetaError)
          throw publishErrorOf(err, clock.now(), {
            uncertainAs: 'transient',
          })
        throw err
      }
      const media = read.data
      const usage = stepUsage(read.usage)
      if (!typeMatches(target, media)) return { outcome: 'problem', reason: 'wrong_type', ...usage }
      // a story may come without a link: it expires in 24 hours, its id is enough (§9.6)
      const permalink = safePermalink(media.permalink)
      if (permalink === null && target.type !== 'story') return { outcome: 'pending', ...usage }
      return { outcome: 'confirmed', permalink, ...usage }
    },
  }
}
