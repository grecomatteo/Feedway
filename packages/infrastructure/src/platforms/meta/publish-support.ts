import {
  PublishError,
  type Clock,
  type PublishedRef,
  type PublishFile,
  type ConnectionCredentials,
  type StepUsage,
  type VideoBytes,
} from '@app/application'
import { publishErrorCodeOfMeta, type PublishErrorCode } from '@app/domain'
import type { MetaUsage } from '@app/domain/platforms/meta'
import { MetaError, type MetaErrorReason } from './errors.js'
import type { MetaGraphClient, MetaResult, MetaTokenCredentials } from './graph-client.js'
import { loadOf } from './load.js'
import type { MetaConnectorApp } from './system-user-connector.js'

// What the Meta publishers share (plan 07 Task 4): what the posts module sees is classified
// here, never a Meta error, never a token.

export interface MetaPublisherDeps {
  client: MetaGraphClient
  clock: Clock
}

/** The connection's credentials as the client takes them; the app is the Meta connector's. */
export function tokenCredentials(credentials: ConnectionCredentials): MetaTokenCredentials {
  const app = credentials.app as MetaConnectorApp
  return { accessToken: credentials.token, appSecret: app.appSecret }
}

export { loadOf }

export const stepUsage = (usage: MetaUsage): StepUsage => ({ usage, load: loadOf(usage) })

/**
 * Meta's code as `target_attempts` keeps it: `code` or `code/subcode`. Instagram's negative
 * codes (-1, -2) keep only their subcode, which is Instagram's own and unique (D-105).
 */
export function platformCodeOf(err: MetaError): string | null {
  const code = rawPlatformCode(err)
  // whatever Meta sends, only what the column accepts is written
  return code !== null && /^[0-9]{1,10}(\/[0-9]{1,10})?$/.test(code) ? code : null
}

function rawPlatformCode(err: MetaError): string | null {
  if (err.metaCode === null) return null
  if (err.metaCode < 0) return err.subcode === null ? null : String(err.subcode)
  return err.subcode === null
    ? String(err.metaCode)
    : `${String(err.metaCode)}/${String(err.subcode)}`
}

// Feedway's code where Meta gave none, or gave one the table does not know.
const CODE_OF_REASON: Partial<Record<MetaErrorReason, PublishErrorCode>> = {
  token_invalid: 'token_invalid',
  token_revoked: 'token_invalid',
  checkpoint: 'token_invalid',
  page_role_missing: 'permission_missing',
  permission_missing: 'permission_missing',
  rate_limited: 'rate_limited',
  media_not_ready: 'media_processing',
  media_rejected: 'media_rejected',
  media_unreachable: 'media_unreachable',
  quota_exhausted: 'quota_exhausted',
  account_restricted: 'account_restricted',
}

/** A Meta error as the posts module sees it. `uncertainAs`: what an uncertain answer becomes. */
export function publishErrorOf(
  err: MetaError,
  now: Date,
  opts: { uncertainAs?: 'uncertain' | 'transient' } = {},
): PublishError {
  const fromTable = publishErrorCodeOfMeta(err.metaCode, err.subcode)
  const code = fromTable === 'meta_error' ? (CODE_OF_REASON[err.reason] ?? fromTable) : fromTable
  const load = err.usage === null ? null : loadOf(err.usage)
  const waitSeconds =
    err.retryAfterSeconds ??
    (load !== null && load.regainMinutes > 0 ? load.regainMinutes * 60 : null)
  return new PublishError({
    kind: err.kind === 'uncertain' ? (opts.uncertainAs ?? 'uncertain') : err.kind,
    code,
    platformCode: platformCodeOf(err),
    retryAt: waitSeconds === null ? null : new Date(now.getTime() + waitSeconds * 1000),
    load,
  })
}

/** Runs a Meta call; a Meta error leaves as a `PublishError`, anything else as it is. */
export async function classified<T>(
  clock: Clock,
  run: () => Promise<T>,
  opts: { uncertainAs?: 'uncertain' | 'transient' } = {},
): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof MetaError) throw publishErrorOf(err, clock.now(), opts)
    throw err
  }
}

/**
 * Errors of a call that publishes that say Meta refused before doing anything: safe to try
 * again. Any other transient answer may come after the post went out: uncertain (D-105.11).
 * A file Meta could not fetch (324/2069019, 389, 2207052) is refused before the post exists: no
 * file, no post (test of 0.20.0, E.3.3).
 */
export const REFUSED_BEFORE_ACTING: ReadonlySet<MetaErrorReason> = new Set([
  'rate_limited',
  'blocked',
  'media_not_ready',
  'media_unreachable',
  'quota_exhausted',
])

/**
 * A download that timed out (Instagram's -2/2207003): Meta may still have acted, and the table
 * does not tell it from a call it answered late. On a call that publishes it stays uncertain.
 */
const DOWNLOAD_TIMED_OUT = 2207003

/** A Meta error of a call that publishes, with the rule above. */
export function publishCallError(err: MetaError, now: Date): PublishError {
  const e = publishErrorOf(err, now)
  if (
    err.kind !== 'transient' ||
    (REFUSED_BEFORE_ACTING.has(err.reason) && err.subcode !== DOWNLOAD_TIMED_OUT)
  )
    return e
  return new PublishError({
    kind: 'uncertain',
    code: e.code,
    platformCode: e.platformCode,
    retryAt: e.retryAt,
    load: e.load,
  })
}

/** An error for a file Meta could not fetch, with the kind of file unless it already says one. */
export function withUnreachable(err: unknown, kind: PublishFile['kind'] | null): unknown {
  if (
    !(err instanceof PublishError) ||
    err.code !== 'media_unreachable' ||
    err.unreachable !== null
  )
    return err
  return new PublishError({
    kind: err.kind,
    code: err.code,
    platformCode: err.platformCode,
    retryAt: err.retryAt,
    load: err.load,
    unreachable: kind,
    maybeFile: err.maybeFile,
  })
}

/** Runs a step whose files are of one kind (null: of two). */
export async function fetching<T>(
  kind: PublishFile['kind'] | null,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (err) {
    throw withUnreachable(err, kind)
  }
}

/**
 * A video's bytes failed to go so many times: from then on it goes by its address (ADR 030). One
 * new sending, because an interruption says nothing of the next one.
 */
export const UPLOAD_TRIES = 2

/**
 * A sending starts only this soon after its step did: with its own 240 seconds it then ends
 * within the step's 300 (`TARGET_STEP_EXPIRE_SECONDS`). Later ones wait for a new step.
 */
export const UPLOAD_START_WITHIN_MS = 20_000

/** Errors of the account or of the file: the way the video goes would not change them. */
const NOT_THE_UPLOAD: ReadonlySet<PublishErrorCode> = new Set([
  'rate_limited',
  'token_invalid',
  'account_restricted',
  'file_wont_publish',
])

/**
 * Sends a video's bytes. `sent`; `failed`: the sending itself did not work, with the error to
 * try it again (`mayBeThere`: Meta could not process it, but may have the file); `refused`: Meta does not take this video's bytes, so again is no use. Any other
 * error, and a worker that stops, leave as they are.
 */
export async function sendVideo(
  clock: Clock,
  file: PublishFile & { kind: 'video' },
  signal: AbortSignal,
  send: (video: VideoBytes) => Promise<MetaResult<{ success: boolean }>>,
): Promise<
  { outcome: 'sent' } | { outcome: 'failed' | 'refused'; error: PublishError; mayBeThere: boolean }
> {
  const video = await file.open()
  // the copy is gone from the storage: its address would not give it either
  if (video === null) throw new PublishError({ kind: 'permanent', code: 'file_wont_publish' })
  let mayBeThere = false
  try {
    const { data } = await classified(
      clock,
      () =>
        send(video).catch((err: unknown) => {
          mayBeThere = err instanceof MetaError && err.reason === 'upload_processing_failed'
          throw err
        }),
      // what it may have left on Meta is never a post
      { uncertainAs: 'transient' },
    )
    if (data.success) return { outcome: 'sent' }
    return {
      outcome: 'failed',
      error: new PublishError({ kind: 'transient', code: 'meta_error' }),
      mayBeThere,
    }
  } catch (error) {
    if (!(error instanceof PublishError) || signal.aborted || NOT_THE_UPLOAD.has(error.code))
      throw error
    return { outcome: error.kind === 'permanent' ? 'refused' : 'failed', error, mayBeThere }
  }
}

/** Spaces and line breaks do not count: Meta may change them (plan 07, Scelta 7). */
export const normalizeCaption = (text: string) => text.replaceAll(/\s+/g, ' ').trim()

/** The uncertain search looks this long after the step started (Scelta 7). */
export const FIND_WINDOW_MS = 10 * 60_000

/**
 * How Meta answers for a post that was taken off: 100/33, or code 10 as for a permission missing
 * (a Page's post on 29/12/2026). Both may also be the account's own trouble.
 */
export const maybeGone = (err: unknown): boolean =>
  err instanceof MetaError && (err.reason === 'not_found_or_forbidden' || err.metaCode === 10)

/** The latest posts one look lists: more than a client publishes between two looks. */
const LISTED_POSTS = 50
/** The posts one look reads by themselves, not found in the list. */
const MAX_SINGLE_READS = 10

/** How a platform reads its published posts, for `lookForPosts`. */
export interface PostReads {
  /** the ids of the latest posts of this kind on the account */
  list(limit: number): Promise<MetaResult<string[]>>
  /** reads one post by its id */
  read(id: string): Promise<MetaResult<unknown>>
  /** reads a post of another list of the account; null: it has none, so nothing is proved */
  readElsewhere?(): Promise<MetaResult<unknown> | null>
}

/**
 * Which posts are still on the account. A post is gone when the account lists its posts without
 * it and the post itself answers `maybeGone`; after a code 10 another post of the account must
 * be readable too, or it may be the permission that is missing: with no other post to read, the
 * post is in neither list. A Meta error of the list, or of that other post, is the account's and
 * leaves as it is.
 */
export async function lookForPosts(
  reads: PostReads,
  posts: readonly Pick<PublishedRef, 'externalPostId' | 'listedOnly'>[],
): Promise<{ there: string[]; gone: string[]; usage: MetaUsage }> {
  const list = await reads.list(LISTED_POSTS)
  let { usage } = list
  const listed = new Set(list.data)
  const there = posts.map((p) => p.externalPostId).filter((id) => listed.has(id))
  const unlisted = posts.filter((p) => !listed.has(p.externalPostId) && p.listedOnly !== true)
  const gone: string[] = []
  /** whether the account lets its posts be read; null: not asked yet */
  let readable: boolean | null = null
  for (const { externalPostId: id } of unlisted.slice(0, MAX_SINGLE_READS)) {
    try {
      usage = (await reads.read(id)).usage
      there.push(id)
      continue
    } catch (err) {
      if (!(err instanceof MetaError)) throw err
      if (!maybeGone(err)) {
        // busy: nothing more is asked; another error says nothing of this post
        if (err.reason === 'rate_limited' || err.reason === 'blocked') break
        continue
      }
      if (err.metaCode === 10) {
        if (readable === null) {
          const [other] = list.data
          const proof =
            other === undefined
              ? ((await reads.readElsewhere?.()) ?? null)
              : await reads.read(other)
          if (proof !== null) usage = proof.usage
          readable = proof !== null
        }
        if (!readable) continue
      }
    }
    gone.push(id)
  }
  return { there, gone, usage }
}
