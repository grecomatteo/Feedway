import {
  DELAY_TOLD_MINUTES,
  LATEST_START_MINUTES,
  MAX_LATENESS_MINUTES,
  PUBLISH_ERROR_CODES,
  UNREACHABLE_LATENESS_MINUTES,
  can,
  canMoveTarget,
  isTooLate,
  isTooLateUnreachable,
  nextUnreachableAt,
  publishedCaption,
  roundIds,
  slowDownUntil,
  type OrgActor,
  type Platform,
  type PlatformRules,
  type PostType,
  type PublishErrorCode,
  type RuleReport,
  type TargetStatus,
} from '@app/domain'
import { isUuid } from '../../identity/index.js'
import type { ConnectionTokens } from '../../ports/connection-tokens.js'
import type { Clock } from '../../ports/clock.js'
import type { MediaHostProbe } from '../../ports/media-host-probe.js'
import type { IdGenerator } from '../../ports/id-generator.js'
import type { Storage } from '../../ports/storage.js'
import type { JobQueue, TargetJobData } from '../../ports/job-queue.js'
import type { Logger } from '../../ports/logger.js'
import type { ConnectionCredentials, PlatformConnectors } from '../../ports/platform-connector.js'
import { PublishError } from '../../ports/platform-publisher.js'
import type {
  PlatformLoad,
  PlatformPublisher,
  PlatformPublishers,
  PlatformQuota,
  PublishTarget,
} from '../../ports/platform-publisher.js'
import type { PostRecord } from '../../ports/posts.js'
import type { PublishingTargetRecord, TargetStepPatch } from '../../ports/publishing.js'
import type { PublishingHistory } from '../../ports/publishing-history.js'
import type { Tx } from '../../ports/tx.js'
import type { UnitOfWork } from '../../ports/unit-of-work.js'
import {
  delayToldOf,
  filesHeldOf,
  maybeFileOf,
  onOtherHost,
  retriedAtOf,
  withFilesHeld,
} from './retry-mark.js'

// What the jobs of the publishing share (plan 07 Task 7): who published, the way to the
// platform, the moves of a destination with their events. Every step reads its destination
// locked, closes the transaction before calling Meta and opens a new one for the outcome.

export interface PublishingWorkerDeps {
  uow: UnitOfWork
  clock: Clock
  queue: Pick<JobQueue, 'send'>
  logger: Logger
  publishers: PlatformPublishers
  connectors: PlatformConnectors
  connectionTokens: ConnectionTokens
  platformRules: ReadonlyMap<Platform, PlatformRules>
  publishingHistory: PublishingHistory
  /**
   * Where Meta downloads the copies (`/m/*`): MEDIA_URL, or PUBLIC_URL without a domain; null: the
   * public host is off.
   */
  publicUrl: URL | null
  /**
   * With a domain (ADR 029): the address of the pictures, PUBLIC_URL through the tunnel, with
   * `publicUrl` behind it when Meta cannot reach them. null: the pictures are on `publicUrl` only.
   */
  imagesUrl: URL | null
  /** The addresses of `publicUrl`, asked after an error that may be the file; null: not measured. */
  mediaHostProbe: MediaHostProbe | null
  ids: IdGenerator
  newPublicToken: () => string
  /** Where the copies are: a cover is read from here when the platform takes its bytes. */
  storage: Pick<Storage, 'get'>
}

/** A job of one step, as the worker hands it. */
export type TargetJob = TargetJobData & {
  organizationId: string
  jobId?: string
  signal?: AbortSignal
}

/** What a step did, for the job's log line: ids and codes only. */
export type StepLog =
  | { outcome: 'skipped'; why: string }
  | { outcome: 'moved'; to: TargetStatus; code?: string }
  | { outcome: 'waiting'; why: string }

export const skipped = (why: string): StepLog => ({ outcome: 'skipped', why })

/** A job of a step for a destination at its generation (P3): one job per key, even if sent twice. */
export interface StepJob {
  name: 'target.prepare' | 'target.publish' | 'target.reconcile' | 'target.verify'
  organizationId: string
  targetId: string
  generation: number
  startAfter?: Date
  /**
   * The reconciler's resend of a job used up without moving its destination (a job that
   * failed, kept a day under its key): a new key every `RESEND_EVERY_MINUTES`. A job of the
   * same generation twice is harmless, the step reads the destination locked.
   */
  resend?: number
}

export const stepKey = (job: Pick<StepJob, 'name' | 'targetId' | 'generation' | 'resend'>) => {
  const key = `${job.targetId}:${job.name.slice('target.'.length)}:${String(job.generation)}`
  return job.resend ? `${key}:r${String(job.resend)}` : key
}

/**
 * Sends the next steps after the commit. A failed send is not lost: the destination has its
 * `next_attempt_at`, and the reconciler sends it again within a minute.
 */
export async function sendSteps(
  deps: Pick<PublishingWorkerDeps, 'queue' | 'logger'>,
  jobs: readonly StepJob[],
): Promise<void> {
  for (const job of jobs) {
    try {
      await deps.queue.send(
        job.name,
        { organizationId: job.organizationId, targetId: job.targetId, generation: job.generation },
        {
          dedupeKey: stepKey(job),
          ...(job.startAfter === undefined ? {} : { startAfter: job.startAfter }),
        },
      )
    } catch (error) {
      deps.logger.error({ err: error, targetId: job.targetId }, 'publishing step not queued')
    }
  }
}

/** A job whose ids are not ones is a bug of its producer: it fails at once. */
export function assertTargetJob(job: TargetJob): void {
  if (!isUuid(job.organizationId)) throw new Error('publishing job without organizationId')
  if (!isUuid(job.targetId)) throw new Error('publishing job without targetId')
  if (!Number.isInteger(job.generation) || job.generation < 0)
    throw new Error('publishing job without generation')
}

/**
 * The person whose «Programma» the post goes out with (P6, `scheduled_by`), if they still
 * may publish it: active in the agency, not disabled, with `post.publish` on the client.
 */
export async function publisherOf(tx: Tx, post: PostRecord): Promise<OrgActor | null> {
  const userId = post.scheduledBy
  if (userId === null) return null
  const membership = await tx.orgMembers.find(post.organizationId, userId)
  if (membership?.status !== 'active') return null
  const user = await tx.users.findById(userId)
  if (user?.status !== 'active') return null
  const actor: OrgActor = {
    userId,
    platformRole: null,
    organizationId: post.organizationId,
    orgRole: membership.role,
    memberships: await tx.workspaceMembers.rolesOf(post.organizationId, userId),
  }
  return can(actor, 'post.publish', {
    organizationId: post.organizationId,
    workspaceId: post.workspaceId,
    ownerId: post.createdBy,
  })
    ? actor
    : null
}

/** The way to the account's platform for this step; null: the account cannot be reached. */
export async function openAccount(
  tx: Tx,
  deps: Pick<PublishingWorkerDeps, 'connectors' | 'connectionTokens' | 'publishers'>,
  organizationId: string,
  accountId: string,
): Promise<{
  account: PublishTarget['account']
  connectionId: string
  credentials: ConnectionCredentials
  publisher: PlatformPublisher
} | null> {
  const account = await tx.accounts.findById(organizationId, accountId)
  if (!account?.active) return null
  const publisher = deps.publishers[account.platform]
  if (!publisher) throw new Error(`no publisher for ${account.platform}`)
  const connection = await tx.connections.findWithToken(organizationId, account.connectionId)
  if (!connection || (connection.status !== 'active' && connection.status !== 'pending'))
    return null
  const connector = deps.connectors[connection.kind]
  if (!connector) throw new Error(`no platform connector for ${connection.kind}`)
  const app = await connector.loadAppCredentials(tx, organizationId)
  if (app === null) return null
  const token = await deps.connectionTokens.open(tx, {
    organizationId,
    id: connection.id,
    tokenEnc: connection.tokenEnc,
  })
  return {
    account: {
      platform: account.platform,
      externalId: account.externalId,
      pageId: account.pageId,
      scopes: connection.scopes,
    },
    connectionId: connection.id,
    credentials: { app, token },
    publisher,
  }
}

/** The blocks of the checks that concern one destination, or the post as a whole. */
export function blocksOf(report: RuleReport, accountId: string): string[] {
  const destination = report.destinations.find((d) => d.accountId === accountId)
  if (!destination) return ['destination_left_out']
  const keys = new Set([...destination.outcomeKeys, ...report.postKeys])
  return report.outcomes.filter((o) => o.level === 'block' && keys.has(o.key)).map((o) => o.code)
}

/**
 * A move of the worker on a destination locked by `lockTarget`, with the post's state saved
 * with it. A move the state machine does not allow is a bug, never written.
 */
export async function moveTarget(
  tx: Tx,
  target: PublishingTargetRecord,
  to: TargetStatus,
  patch: Omit<TargetStepPatch, 'status'> = {},
): Promise<number> {
  if (to !== target.status && !canMoveTarget(target.status, to, 'worker'))
    throw new Error(`the worker cannot move a destination from ${target.status} to ${to}`)
  const saved = await tx.publishing.saveStep(target.organizationId, target.id, {
    ...patch,
    status: to,
  })
  if (!saved) throw new Error('destination gone while locked')
  return saved.generation
}

export const eventOf = (target: PublishingTargetRecord, code: PublishErrorCode | null) => ({
  postId: target.postId,
  targetId: target.id,
  accountId: target.accountId,
  workspaceId: target.workspaceId,
  ...(code === null ? {} : { code }),
})

/** `failed` with its code, and the events stage 8 tells of (§12.2). */
export async function failTarget(
  tx: Tx,
  target: PublishingTargetRecord,
  code: PublishErrorCode,
): Promise<StepLog> {
  await moveTarget(tx, target, 'failed', {
    lastErrorCode: code,
    lastErrorMessage: null,
    nextAttemptAt: null,
    claimedUntil: null,
  })
  await tx.outbox.record({
    organizationId: target.organizationId,
    type: 'post.target_failed',
    payload: eventOf(target, code),
  })
  // the activity of the outcome tells it, also when no call was made (too late, a file, the
  // token) and after a «Riprova» (D-120.8)
  await tx.audit.record({
    organizationId: target.organizationId,
    actorId: null,
    source: 'system',
    action: 'post.target_failed',
    entity: 'post',
    entityId: target.postId,
    workspaceId: target.workspaceId,
    ip: null,
    data: { accountId: target.accountId, code },
  })
  if (code === 'file_wont_publish')
    await tx.outbox.record({
      organizationId: target.organizationId,
      type: 'post.file_wont_publish',
      payload: eventOf(target, null),
    })
  return { outcome: 'moved', to: 'failed', code }
}

/** A story leaves the account by itself after a day: missing from then on, it was not taken off. */
export const storyOver = (
  type: PostType,
  target: Pick<PublishingTargetRecord, 'publishedAt'>,
  now: Date,
) =>
  type === 'story' &&
  target.publishedAt !== null &&
  target.publishedAt <= plusMinutes(now, -23 * 60)

/**
 * `removed` (§9.6): it was out, and the account works without it. Nobody's error, and Meta does
 * not say who took it off: a light notice, and the activity's line. It is never published again
 * by itself.
 */
export async function removeTarget(
  tx: Tx,
  target: PublishingTargetRecord,
  now: Date,
): Promise<StepLog> {
  await moveTarget(tx, target, 'removed', {
    nextAttemptAt: null,
    lastErrorCode: null,
    verification: { outcome: 'removed' },
    missingAt: null,
    removedAt: now,
  })
  await tx.outbox.record({
    organizationId: target.organizationId,
    type: 'post.target_removed',
    payload: eventOf(target, null),
  })
  await tx.audit.record({
    organizationId: target.organizationId,
    actorId: null,
    source: 'system',
    action: 'post.target_removed',
    entity: 'post',
    entityId: target.postId,
    workspaceId: target.workspaceId,
    ip: null,
    data: { accountId: target.accountId },
  })
  return { outcome: 'moved', to: 'removed' }
}

/**
 * `paused` (plan 07 «Pausa»): the person who scheduled may no longer publish, or the agency is
 * suspended, which hears of nothing (no event).
 */
export async function pauseTarget(
  tx: Tx,
  target: PublishingTargetRecord,
  code: 'author_lost_permission' | 'organization_suspended',
): Promise<StepLog> {
  await moveTarget(tx, target, 'paused', {
    lastErrorCode: code,
    lastErrorMessage: null,
    nextAttemptAt: null,
    claimedUntil: null,
  })
  if (code !== 'organization_suspended')
    await tx.outbox.record({
      organizationId: target.organizationId,
      type: 'post.paused',
      payload: eventOf(target, code),
    })
  return { outcome: 'moved', to: 'paused', code }
}

/**
 * The client of the destination was archived (D-70): it publishes nothing. A plain read, not
 * through the author's visibility: the archiving waits for the post this step holds, and then
 * brings back to draft what is still in the panel's reach. A client not found publishes nothing
 * either.
 */
export async function clientArchived(tx: Tx, target: PublishingTargetRecord): Promise<boolean> {
  const workspace = await tx.workspaces.findById(target.organizationId, target.workspaceId)
  return workspace === null || workspace.archivedAt !== null
}

/**
 * `cancelled` (review R7): a destination of an archived client that has not started publishing,
 * left by the archiving because another destination of its post was already out. No event: the
 * person who archived knows.
 */
export async function cancelArchived(tx: Tx, target: PublishingTargetRecord): Promise<StepLog> {
  await moveTarget(tx, target, 'cancelled', {
    nextAttemptAt: null,
    claimedUntil: null,
    recheckAt: null,
  })
  return { outcome: 'moved', to: 'cancelled', code: 'client_archived' }
}

/**
 * D-118: the moment past which nothing of a publication goes on, but a file being processed;
 * a wait or a new attempt set after it fails at once instead of waiting for nothing. A
 * destination its files held (`filesHeld`) has the whole day of `UNREACHABLE_LATENESS_MINUTES`.
 */
export const lateLimitOf = (
  scheduledAt: Date,
  target: Pick<PublishingTargetRecord, 'verification'>,
): Date =>
  plusMinutes(
    latestOf(scheduledAt, retriedAtOf(target)),
    filesHeldOf(target) ? UNREACHABLE_LATENESS_MINUTES : MAX_LATENESS_MINUTES,
  )

/** R4: the moment past which nothing of the first publication starts any more. */
export const latestStartOf = (
  scheduledAt: Date,
  target: Pick<PublishingTargetRecord, 'verification'>,
): Date => plusMinutes(latestOf(scheduledAt, retriedAtOf(target)), LATEST_START_MINUTES)

/**
 * The destination is late because Meta could not reach its files: it goes on past the other
 * limits, until it is out or the day is over (Matteo, 29/12/2026: the post goes out as soon as
 * it can). A step its worker missed by more than 15 minutes is another delay (D-77 b): after a
 * restored backup the post may be out already, and going on would publish it twice.
 */
export const heldByFiles = (
  target: Pick<PublishingTargetRecord, 'verification' | 'nextAttemptAt'>,
  startAt: Date,
  now: Date,
): boolean =>
  filesHeldOf(target) &&
  !isTooLateUnreachable(startAt, now) &&
  target.nextAttemptAt !== null &&
  !isTooLate(target.nextAttemptAt, now)

/**
 * The number of the attempt that just failed for another reason. The rounds on files Meta could
 * not reach are not limited by a number, so they leave the other errors their three attempts.
 */
export const attemptNumberOf = (
  before: Pick<PublishingTargetRecord, 'attempts' | 'lastErrorCode'>,
  /** the error of now: a Page's video has only the usual attempts for its files too */
  code: string,
): number =>
  before.lastErrorCode === 'media_unreachable' && code !== 'media_unreachable'
    ? 1
    : before.attempts + 1

/**
 * After a call Meta refused because it could not reach a file: at once on the other address of
 * the pictures when there is one (never for a video, which has only one: the pictures of its
 * carousel stay where they work), then rounds of both. Nothing of the post exists on the
 * platform after such an answer, so trying again never doubles it. `tell`: the post is getting
 * late, and nobody was told. null: the day is over.
 */
export function afterUnreachable(
  target: Pick<PublishingTargetRecord, 'attempts' | 'verification'>,
  files: { otherHost: boolean },
  /** the kind of file Meta could not fetch; null when it did not say */
  unreachable: PublishError['unreachable'],
  scheduledAt: Date,
  now: Date,
  /** not before the platform serves the account again (§8.6) */
  notBefore: Date,
): {
  patch: Pick<TargetStepPatch, 'attempts' | 'verification'> & { nextAttemptAt: Date }
  tell: boolean
} | null {
  const startAt = latestOf(scheduledAt, retriedAtOf(target))
  const other = changesAddress(target, files, unreachable)
  const attempts = target.attempts + 1
  const at = other ? notBefore : latestOf(nextUnreachableAt(now, attempts), notBefore)
  if (isTooLateUnreachable(startAt, at)) return null
  const tell =
    !delayToldOf(target) && at.getTime() > plusMinutes(startAt, DELAY_TOLD_MINUTES).getTime()
  return {
    patch: {
      ...(other ? {} : { attempts }),
      nextAttemptAt: at,
      verification: withFilesHeld(target, { otherHost: other, told: tell }),
    },
    tell,
  }
}

/** The next step gives Meta the other address of the pictures, at once and without counting. */
const changesAddress = (
  target: Pick<PublishingTargetRecord, 'verification'>,
  files: { otherHost: boolean },
  unreachable: PublishError['unreachable'],
): boolean => files.otherHost && unreachable !== 'video' && !onOtherHost(target)

/** So many errors that may be the file's, with the host answering, and the file is the cause. */
const MAYBE_FILE_LIMIT = 3

/** The files' host now, after an error that may also be the file's; null: nothing to know. */
export async function mediaHostNow(
  deps: Pick<PublishingWorkerDeps, 'mediaHostProbe' | 'logger'>,
  result: unknown,
): Promise<'answers' | 'down' | 'unknown' | null> {
  if (!(result instanceof PublishError) || !result.maybeFile) return null
  // nobody measures this host: the usual attempts, then the error is believed
  if (deps.mediaHostProbe === null) return 'answers'
  try {
    const found = await deps.mediaHostProbe.measure()
    if (found === null) return 'unknown'
    return found.length > 0 && found.every((a) => a.ok) ? 'answers' : 'down'
  } catch (error) {
    deps.logger.warn({ err: error }, "the files' host could not be measured")
    return 'unknown'
  }
}

/** The count of those errors after this one; the file is refused at `MAYBE_FILE_LIMIT`. */
export function countMaybeFile(
  target: Pick<PublishingTargetRecord, 'verification'>,
  files: { otherHost: boolean },
  unreachable: PublishError['unreachable'],
  host: 'answers' | 'down' | 'unknown',
): { count: number; refused: boolean } {
  const before = maybeFileOf(target)
  // a round on two addresses counts once
  const same = host === 'unknown' || changesAddress(target, files, unreachable)
  const count = host === 'down' ? 0 : same ? before : before + 1
  return { count, refused: count >= MAYBE_FILE_LIMIT }
}

/** The step tried again after `afterUnreachable`, with the word to the people when it is late. */
export async function retryUnreachable(
  tx: Tx,
  target: PublishingTargetRecord,
  call: { otherHost: boolean; scheduledAt: Date },
  result: PublishError,
  step: 'prepare' | 'publish',
  now: Date,
): Promise<{ log: StepLog; jobs: StepJob[] }> {
  const slow = await slowDownOf(tx, target, step, now)
  const again = afterUnreachable(
    target,
    call,
    result.unreachable,
    call.scheduledAt,
    now,
    latestOf(now, result.retryAt, slow),
  )
  if (again === null) return { log: await failTarget(tx, target, result.code), jobs: [] }
  const generation = await moveTarget(tx, target, 'retrying', {
    step,
    ...again.patch,
    claimedUntil: null,
    lastErrorCode: result.code,
  })
  if (again.tell)
    await tx.outbox.record({
      organizationId: target.organizationId,
      type: 'post.target_delayed',
      payload: { ...eventOf(target, null), reason: 'files_delayed' },
    })
  return {
    log: { outcome: 'moved', to: 'retrying', code: result.code },
    jobs: [
      {
        name: `target.${step}`,
        organizationId: target.organizationId,
        targetId: target.id,
        generation,
        startAfter: again.patch.nextAttemptAt,
      },
    ],
  }
}

const KNOWN_CODES = new Set<string>(PUBLISH_ERROR_CODES)

/**
 * Why a destination past the 60 minutes did not go out (R4): the error it was trying again
 * after, if any (the quota, Meta's load), else `too_late`.
 */
export function lateCodeOf(target: PublishingTargetRecord): PublishErrorCode {
  const last = target.lastErrorCode
  return target.status === 'retrying' && last !== null && KNOWN_CODES.has(last)
    ? (last as PublishErrorCode)
    : 'too_late'
}

/** The step looks again at `at`, in a new generation: the job of this one has been used. */
export async function waitTarget(
  tx: Tx,
  target: PublishingTargetRecord,
  name: StepJob['name'],
  at: Date,
  why: string,
  patch: Omit<TargetStepPatch, 'renew' | 'nextAttemptAt'> = {},
): Promise<{ log: StepLog; job: StepJob }> {
  const saved = await tx.publishing.saveStep(target.organizationId, target.id, {
    claimedUntil: null,
    ...patch,
    nextAttemptAt: at,
    renew: true,
  })
  if (!saved) throw new Error('destination gone while locked')
  return {
    log: { outcome: 'waiting', why },
    job: {
      name,
      organizationId: target.organizationId,
      targetId: target.id,
      generation: saved.generation,
      startAfter: at,
    },
  }
}

/** The latest of the times given, nulls left out. */
export const latestOf = (first: Date, ...others: (Date | null)[]): Date =>
  others.reduce<Date>((a, b) => (b !== null && b > a ? b : a), first)

export const plusMinutes = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000)

/**
 * The usernames a destination invites (D-125): Instagram's photos, carousels and reels only;
 * a story and Facebook go out without them.
 */
export const collaboratorsOf = (
  post: Pick<PostRecord, 'type' | 'instagramCollaborators'>,
  platform: Platform,
): string[] =>
  platform === 'instagram' && post.type !== 'story' ? [...post.instagramCollaborators] : []

/** Where Meta downloads a copy (`/m/<token>.<ext>`, spec §16.1). */
export function publicFileUrl(base: URL, token: string, mime: string): string {
  return new URL(`/m/${token}.${mime === 'video/mp4' ? 'mp4' : 'jpg'}`, base).toString()
}

/** Below this share of its quota left, the account is told nearly out (`account.quota_low`). */
export const QUOTA_LOW_BELOW = 0.1

/**
 * What an answer said of the platform's limits, saved on the account for the next steps (§8.6):
 * the usage, which slows down the account or the agency, and the quota, which is told once per
 * window when nearly over (plan 07 «Eventi»). An answer that said nothing leaves the last one.
 */
export async function recordReadings(
  tx: Tx,
  target: PublishingTargetRecord,
  answer: { load: PlatformLoad | null; quota?: PlatformQuota | undefined },
  at: Date,
): Promise<void> {
  const { organizationId, accountId } = target
  const { load, quota } = answer
  if (load && (load.accountPercent !== null || load.appPercent !== null))
    await tx.accounts.recordUsageReading(organizationId, accountId, { ...load, readAt: at })
  if (!quota || quota.total <= 0) return
  await tx.accounts.recordQuota(organizationId, accountId, quota, at)
  const left = Math.max(0, quota.total - quota.used)
  if (left >= quota.total * QUOTA_LOW_BELOW) return
  const since = new Date(at.getTime() - quota.windowSeconds * 1000)
  if (await tx.accounts.markQuotaLow(organizationId, accountId, at, since))
    await tx.outbox.record({
      organizationId,
      type: 'account.quota_low',
      payload: { accountId, left, total: quota.total },
    })
}

/**
 * When the step may run, slowed down by the usage the last answers said (§8.6); null: now.
 * `publish` waits only above 95%, so a post does not miss its time.
 */
export async function slowDownOf(
  tx: Tx,
  target: PublishingTargetRecord,
  step: 'prepare' | 'publish',
  now: Date,
): Promise<Date | null> {
  const readings = await tx.accounts.usageReadings(target.organizationId, target.accountId)
  return slowDownUntil(step, readings, now)
}

/**
 * What a reading step (the search, the verification) hands the platform: the destination as it
 * went out, without the checks of a publication (the person who scheduled may be gone, the post
 * may be read all the same). null: the account cannot be reached.
 */
export async function readTargetOf(
  tx: Tx,
  deps: Pick<PublishingWorkerDeps, 'connectors' | 'connectionTokens' | 'publishers'>,
  target: PublishingTargetRecord,
  post: PostRecord,
): Promise<{ target: PublishTarget; publisher: PlatformPublisher; connectionId: string } | null> {
  const opened = await openAccount(tx, deps, target.organizationId, target.accountId)
  if (!opened) return null
  return {
    publisher: opened.publisher,
    connectionId: opened.connectionId,
    target: {
      targetId: target.id,
      account: opened.account,
      credentials: opened.credentials,
      type: post.type,
      // Facebook: a reel beyond its length went out as a video, by the choice of the editor
      asVideo:
        post.type === 'reel' && post.options.choices.some((c) => c.option === 'publish_as_video'),
      caption: publishedCaption(
        { type: post.type, caption: { common: post.caption, ...post.captionByPlatform } },
        opened.account.platform,
      ),
      shareToFeed: post.options.shareToFeed,
      collaborators: collaboratorsOf(post, opened.account.platform),
      metaIds: roundIds(target.metaIds),
      externalPostId: target.externalPostId,
    },
  }
}

/**
 * `confirmed` (§9.6) with the post's link, and the events: this destination, and the post once
 * every destination not cancelled is confirmed.
 */
export async function confirmTarget(
  tx: Tx,
  target: PublishingTargetRecord,
  fields: {
    permalink: string | null
    at: Date
    verification: Record<string, unknown>
    /** «Segna come verificato» is the panel's move from `problem` */
    by?: 'panel' | 'worker'
  },
): Promise<StepLog> {
  const patch = {
    permalink: fields.permalink ?? target.permalink,
    verifiedAt: fields.at,
    verification: fields.verification,
    nextAttemptAt: null,
    lastErrorCode: null,
    missingAt: null,
    removedAt: null,
  }
  if (fields.by === 'panel') {
    if (!canMoveTarget(target.status, 'confirmed', 'panel'))
      throw new Error(`the panel cannot confirm a destination in ${target.status}`)
    const saved = await tx.publishing.saveStep(target.organizationId, target.id, {
      ...patch,
      status: 'confirmed',
    })
    if (!saved) throw new Error('destination gone while locked')
  } else await moveTarget(tx, target, 'confirmed', patch)
  await tx.outbox.record({
    organizationId: target.organizationId,
    type: 'post.target_confirmed',
    payload: eventOf(target, null),
  })
  const all = await tx.publishing.targetsOfPost(target.organizationId, target.postId)
  const live = all.filter((t) => t.status !== 'cancelled')
  if (live.every((t) => t.status === 'confirmed'))
    await tx.outbox.record({
      organizationId: target.organizationId,
      type: 'post.confirmed',
      payload: { postId: target.postId, workspaceId: target.workspaceId },
    })
  return { outcome: 'moved', to: 'confirmed' }
}
