import {
  DomainError,
  distinctCopies,
  instantToZoned,
  isTooLate,
  prepareAt,
  recheckAt,
  storedTimeZone,
  type OrgActor,
  type RuleReport,
} from '@app/domain'
import { assertAgentScheduling } from '../agents/index.js'
import type { PostRecord, PostScope } from '../ports/posts.js'
import type { Tx } from '../ports/tx.js'
import { requestPublishCopies } from '../media/index.js'
import { checkPostInTx, publishFilesOfPost } from '../rules/index.js'
import { sendSteps, type StepJob } from './publishing/context.js'
import {
  agencyDay,
  assertDailyLimit,
  cannotChangeScheduled,
  cannotSchedule,
  changeOf,
  isScheduledForPanel,
  lockedPost,
  mayPublish,
  openPosts,
  postNotFound,
  recordPost,
  versionConflict,
  writeParts,
  wrongState,
  type AgencyOfPosts,
  type PostContent,
  type PostsDeps,
  type PostWhenInput,
} from './common.js'
import { readPost, type PostDto } from './read.js'
import { noDate, toCheckInput } from './to-check-input.js'
import type { RequestContext } from '../request-context.js'

// Scheduling (spec §11.2 point 8, §11.9; plan 06 Task 4). The checks run again on the saved
// post, inside the transaction that writes it: the panel is not the only defence. Scheduling,
// back to draft and cancelling take `post.publish`, which the Publisher holds on every post of
// the workspace; `scheduled_by` says who did it.

/** 422 with the checks of the saved post: the editor shows what to fix. */
export const notSchedulable = (report: RuleReport) =>
  new DomainError('VALIDATION', 'Il post ha dei problemi da risolvere prima di programmarlo', {
    reason: 'post_not_schedulable',
    report,
  })

/**
 * What a change of the schedule sends after its commit (plan 07 P3): the first step of each
 * destination, and the worker's wake-up when copies are waiting to be made.
 */
export interface AfterSchedule {
  steps: StepJob[]
  copiesFor: string | null
}

export const NOTHING_AFTER: AfterSchedule = { steps: [], copiesFor: null }

/** Sends what the change asked for; a send that fails is sent again by the reconciler. */
export async function sendAfterSchedule(
  deps: Pick<PostsDeps, 'queue' | 'logger'>,
  organizationId: string,
  after: AfterSchedule,
): Promise<void> {
  await sendSteps(deps, after.steps)
  if (after.copiesFor !== null)
    await deps.queue
      .send('media.publish_copies', { organizationId, postId: after.copiesFor })
      .catch((error: unknown) => {
        deps.logger.error({ err: error }, 'publish copies wake-up not queued')
      })
}

/**
 * The checks of the saved post (`purpose: 'save'`), then its destinations as scheduled: each
 * with the fingerprint of what it publishes (P3) and the time of its preparation (`prepareAt`);
 * a destination a choice leaves out (another platform skipped) is cancelled, it never goes out.
 * The copies its files need are asked for now, hours before (Scelta 4).
 */
export async function scheduleSaved(
  tx: Tx,
  deps: PostsDeps,
  actor: OrgActor,
  organization: AgencyOfPosts,
  scope: PostScope,
  postId: string,
  previousAt: Date | null,
  opts: { now?: boolean; checked?: RuleReport } = {},
): Promise<AfterSchedule> {
  const saved = await tx.posts.find(scope, postId)
  if (!saved) throw postNotFound()
  // «Pubblica subito» (Scelta 2): the checks of a save, without the rule of the date
  const input = toCheckInput(saved, 'save')
  // `checked`: the caller ran the checks and the day's limit in this transaction already
  const report =
    opts.checked ??
    (await checkPostInTx(tx, deps, actor, opts.now ? { ...input, when: { mode: 'now' } } : input))
  if (!report.canSchedule) throw notSchedulable(report)
  const at = saved.scheduledAt
  if (at === null) throw noDate()
  const timeZone = storedTimeZone(organization.settings)
  if (
    opts.checked === undefined &&
    (previousAt === null ||
      agencyDay(previousAt, timeZone).localDate !== agencyDay(at, timeZone).localDate)
  )
    await assertDailyLimit(tx, organization, saved, at)
  const going = new Map(report.destinations.map((d) => [d.accountId, d.fingerprint]))
  const now = deps.clock.now()
  const startAt = prepareAt(at, now)
  // checked again 3 hours before, or at once when fewer are left (Scelta 4); not a post that
  // goes now, checked just above
  const checkAt = opts.now ? null : recheckAt(at, now)
  await tx.posts.replaceTargets(
    scope,
    saved.id,
    saved.targets.map((t) =>
      going.has(t.accountId)
        ? {
            accountId: t.accountId,
            status: 'scheduled',
            fingerprint: going.get(t.accountId) ?? null,
            nextAttemptAt: startAt,
            recheckAt: checkAt,
          }
        : { accountId: t.accountId, status: 'cancelled', fingerprint: null },
    ),
  )
  const files = await publishFilesOfPost(tx, deps, scope, toCheckInput(saved, 'publish'), report)
  const asked = await requestPublishCopies(
    tx,
    { ids: deps.ids, newPublicToken: deps.newPublicToken },
    scope,
    distinctCopies(files),
  )
  const steps = (await tx.publishing.targetsOfPost(scope.organizationId, saved.id))
    .filter((t) => t.status === 'scheduled')
    .map((t): StepJob => ({
      name: 'target.prepare',
      organizationId: scope.organizationId,
      targetId: t.id,
      generation: t.generation,
      startAfter: startAt,
    }))
  return { steps, copiesFor: asked > 0 ? saved.id : null }
}

/** «Programma»: a draft with a date, whose checks pass. */
export async function schedulePost(
  deps: PostsDeps,
  actor: OrgActor,
  input: { workspaceId: string; postId: string; version: number },
  request: RequestContext,
): Promise<PostDto> {
  const { dto, after } = await deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope, organization } = await openPosts(tx, actor, input.workspaceId, {
        write: true,
      })
      if (!organization) throw postNotFound()
      const post = await lockedPost(tx, scope, input.postId)
      if (!mayPublish(current, post)) throw cannotSchedule()
      if (post.version !== input.version) throw versionConflict()
      if (post.status !== 'draft') throw wrongState(post.status, 'schedule')
      if (post.scheduledAt === null) throw noDate()
      // one at a time in the agency: the posts of a day, and a file deleted meanwhile
      await tx.posts.lockSchedule(scope.organizationId)
      // an agent's call: the Owner's limit for agents, under the same lock (plan 10 Task M6)
      await assertAgentScheduling(tx, organization, deps.clock.now(), request)
      const version = await tx.posts.update(
        scope,
        post.id,
        {
          type: post.type,
          caption: post.caption,
          captionByPlatform: post.captionByPlatform,
          scheduledAt: post.scheduledAt,
          status: 'scheduled',
          options: post.options,
          scheduledBy: current.userId,
          updatedBy: current.userId,
        },
        post.version,
      )
      if (version === null) throw versionConflict()
      const after = await scheduleSaved(tx, deps, current, organization, scope, post.id, null)
      await recordPost(tx, current, 'post.scheduled', post, request)
      return { dto: await readPost(tx, current, scope, post.id), after }
    },
  )
  await sendAfterSchedule(deps, actor.organizationId, after)
  return dto
}

/**
 * «Pubblica subito» (§11.2 point 6, plan 07 Scelta 2): a draft goes at once, on every
 * destination its checks keep. The checks are those of a save, without the date's: the date
 * becomes now, and the preparation starts at once (`prepareAt` of a time already here). It takes
 * `post.publish`, as «Programma», and writes who gave the go in `scheduled_by` (P6).
 */
export async function publishNow(
  deps: PostsDeps,
  actor: OrgActor,
  input: { workspaceId: string; postId: string; version: number },
  request: RequestContext,
): Promise<PostDto> {
  const { dto, after } = await deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope, organization } = await openPosts(tx, actor, input.workspaceId, {
        write: true,
      })
      if (!organization) throw postNotFound()
      const post = await lockedPost(tx, scope, input.postId)
      if (!mayPublish(current, post)) throw cannotSchedule()
      if (post.version !== input.version) throw versionConflict()
      if (post.status !== 'draft') throw wrongState(post.status, 'publishNow')
      await tx.posts.lockSchedule(scope.organizationId)
      const now = deps.clock.now()
      await assertAgentScheduling(tx, organization, now, request)
      const version = await tx.posts.update(
        scope,
        post.id,
        {
          type: post.type,
          caption: post.caption,
          captionByPlatform: post.captionByPlatform,
          scheduledAt: now,
          status: 'scheduled',
          options: post.options,
          scheduledBy: current.userId,
          updatedBy: current.userId,
        },
        post.version,
      )
      if (version === null) throw versionConflict()
      const after = await scheduleSaved(tx, deps, current, organization, scope, post.id, null, {
        now: true,
      })
      await recordPost(tx, current, 'post.published_now', post, request)
      return { dto: await readPost(tx, current, scope, post.id), after }
    },
  )
  await sendAfterSchedule(deps, actor.organizationId, after)
  return dto
}

/**
 * «Salva modifiche» of a scheduled post: the same checks as «Programma», and it stays
 * scheduled. Changing its content takes both the content's permission and `post.publish`: an
 * Editor only saves drafts (§11.2).
 */
export async function saveScheduled(
  tx: Tx,
  deps: PostsDeps,
  actor: OrgActor,
  organization: AgencyOfPosts,
  post: PostRecord,
  content: PostContent,
): Promise<AfterSchedule> {
  if (!mayPublish(actor, post)) throw cannotChangeScheduled()
  if (content.when === null)
    throw new DomainError('VALIDATION', 'Un post programmato ha bisogno di giorno e ora', {
      field: 'when',
    })
  const scope = { organizationId: post.organizationId, workspaceId: post.workspaceId }
  await tx.posts.lockSchedule(scope.organizationId)
  const change = changeOf(post, content, actor.userId, 'scheduled')
  // The editor shows the time to the minute: a time it did not change stays the post's own, to
  // the second (a «Pubblica subito» has seconds; an hour that repeats in October keeps its side).
  const kept = post.scheduledAt !== null && sameWhen(content.when, post.scheduledAt, post.timezone)
  if (kept) change.scheduledAt = post.scheduledAt
  const version = await tx.posts.update(scope, post.id, change, post.version)
  if (version === null) throw versionConflict()
  await writeParts(tx, scope, post.id, content, 'scheduled')
  // A post whose time came while it was being prepared (a slow video, «Pubblica subito») is
  // still edited (P2): it goes at once, as long as it is not late for Meta yet.
  const at = change.scheduledAt
  const now = deps.clock.now()
  const goesNow = kept && at !== null && at.getTime() <= now.getTime() && !isTooLate(at, now)
  return scheduleSaved(tx, deps, actor, organization, scope, post.id, post.scheduledAt, {
    now: goesNow,
  })
}

function sameWhen(when: PostWhenInput, at: Date, timeZone: string): boolean {
  if (when === null) return false
  const local = instantToZoned(at, timeZone)
  return local.localDate === when.localDate && local.localTime === when.localTime
}

/** The destinations of the post, all in one state, without fingerprints. */
async function moveTargets(
  tx: Tx,
  scope: PostScope,
  post: PostRecord,
  status: 'draft' | 'cancelled',
) {
  await tx.posts.replaceTargets(
    scope,
    post.id,
    post.targets.map((t) => ({ accountId: t.accountId, status, fingerprint: null })),
  )
}

/** A scheduled post, moved by someone with `post.publish` to the state asked (P7). */
async function moveScheduled(
  deps: Pick<PostsDeps, 'uow'>,
  actor: OrgActor,
  input: { workspaceId: string; postId: string; version: number },
  to: 'draft' | 'cancelled',
  request: RequestContext,
): Promise<PostDto> {
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope } = await openPosts(tx, actor, input.workspaceId, { write: true })
      const post = await lockedPost(tx, scope, input.postId)
      if (!mayPublish(current, post)) throw cannotChangeScheduled()
      if (post.version !== input.version) throw versionConflict()
      // P2: also during the preparation, until a destination is being published
      if (!(await isScheduledForPanel(tx, post)))
        throw wrongState(post.status, to === 'draft' ? 'unschedule' : 'cancel')
      const version = await tx.posts.update(
        scope,
        post.id,
        {
          type: post.type,
          caption: post.caption,
          captionByPlatform: post.captionByPlatform,
          scheduledAt: post.scheduledAt,
          status: to,
          options: post.options,
          scheduledBy: post.scheduledBy,
          updatedBy: current.userId,
        },
        post.version,
      )
      if (version === null) throw versionConflict()
      await moveTargets(tx, scope, post, to)
      await recordPost(
        tx,
        current,
        to === 'draft' ? 'post.unscheduled' : 'post.cancelled',
        post,
        request,
      )
      return readPost(tx, current, scope, post.id)
    },
  )
}

/** «Riporta in bozza»: the post leaves the schedule and keeps everything (P7). */
export const unschedulePost = (
  deps: Pick<PostsDeps, 'uow'>,
  actor: OrgActor,
  input: { workspaceId: string; postId: string; version: number },
  request: RequestContext,
) => moveScheduled(deps, actor, input, 'draft', request)

/** «Annulla»: the post goes out on no account; it can then be deleted. */
export const cancelPost = (
  deps: Pick<PostsDeps, 'uow'>,
  actor: OrgActor,
  input: { workspaceId: string; postId: string; version: number },
  request: RequestContext,
) => moveScheduled(deps, actor, input, 'cancelled', request)
