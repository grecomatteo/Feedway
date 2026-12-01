import {
  DomainError,
  can,
  checkLimit,
  instantToZoned,
  parseLimits,
  storedTimeZone,
  zonedToInstant,
  type OrgActor,
  type Platform,
  type PlatformRules,
  type PostCaption,
  type PostCover,
  type PostStatus,
  type PostType,
  type RuleChoice,
} from '@app/domain'
import { getAccountsForRules } from '../accounts/index.js'
import { isUuid } from '../identity/index.js'
import { getMediaForPosts } from '../media/index.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { JobQueue } from '../ports/job-queue.js'
import type { Logger } from '../ports/logger.js'
import type { PostChange, PostRecord, PostScope } from '../ports/posts.js'
import type { PublishingHistory } from '../ports/publishing-history.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { assertActiveOrganization, currentActor, workspaceNotFound } from '../workspaces/index.js'
import { auditOrigin, type RequestContext } from '../request-context.js'

// What the use cases of the posts share: who sees the workspace, who may touch a post, the
// content as the editor sends it.

export const postNotFound = () => new DomainError('NOT_FOUND', 'Post non trovato')

/** §11.9: someone saved the post between the read and this write. */
export const versionConflict = () =>
  new DomainError(
    'CONFLICT',
    'Il post è stato modificato da un’altra persona: ricarica per vedere la versione nuova',
    { reason: 'post_version_conflict' },
  )

export const cannotEdit = () =>
  new DomainError('FORBIDDEN', 'Questo post è di un’altra persona: non puoi modificarlo')

/** «Programma» of a draft: the draft itself stays as it was saved. */
export const cannotSchedule = () =>
  new DomainError(
    'FORBIDDEN',
    'Non puoi programmare post in questo cliente: la bozza resta salvata per chi può farlo',
  )

/** A scheduled post: changing it, back to draft, cancelling. */
export const cannotChangeScheduled = () =>
  new DomainError(
    'FORBIDDEN',
    'Non puoi modificare un post programmato: chiedi a chi può programmare in questo cliente',
  )

/** The local day and time of the post, in its time zone; null: no date yet. */
export type PostWhenInput = { localDate: string; localTime: string } | null

/** What the editor saves (spec §11.2). */
export interface PostContent {
  type: PostType
  mediaIds: readonly string[]
  cover: PostCover | null
  caption: PostCaption
  destinations: readonly { accountId: string }[]
  when: PostWhenInput
  shareToFeed: boolean
  /** Instagram's invited collaborators (D-125), as typed: the checks say what is wrong */
  instagramCollaborators: readonly string[]
  choices: readonly RuleChoice[]
}

/**
 * The workspace of the request, for a member who sees it (`workspace.view`, the Viewer
 * included), read again in the transaction. A write also needs the agency active and the
 * client not archived.
 */
export async function openPosts(
  tx: Tx,
  actor: OrgActor,
  workspaceId: string,
  opts: { write: boolean },
) {
  if (!isUuid(workspaceId)) throw workspaceNotFound()
  const { organizationId } = actor
  const current = await currentActor(tx, actor)
  const workspace = await tx.workspaces.findVisibleById(current, workspaceId)
  if (!workspace || !can(current, 'workspace.view', { organizationId, workspaceId }))
    throw workspaceNotFound()
  const scope: PostScope = { organizationId, workspaceId: workspace.id }
  if (!opts.write) return { current, workspace, scope, organization: null }
  const organization = await assertActiveOrganization(tx, organizationId)
  // a write waits for an archiving under way, and archiving waits for the writes: a post is
  // never scheduled in a client that was just archived (D-70, its scheduled posts go back to
  // draft in the same transaction)
  const locked = await tx.workspaces.findForShare(organizationId, workspace.id)
  if (!locked || locked.archivedAt !== null)
    throw new DomainError('CONFLICT', 'Il cliente è archiviato: i suoi post non si modificano')
  return { current, workspace, scope, organization }
}

/**
 * A post in «Eliminati» takes no write but «Ripristina» and «Elimina per sempre» (plan 09
 * Scelta 12): the editor stops its autosave on this reason and shows the post read-only.
 */
export const postTrashed = () =>
  new DomainError('CONFLICT', 'Questa bozza è stata eliminata: ripristinala per modificarla', {
    reason: 'post_trashed',
  })

export function assertNotTrashed(post: Pick<PostRecord, 'trashedAt'>): void {
  if (post.trashedAt !== null) throw postTrashed()
}

/**
 * The post, locked until the transaction ends: its writes go one at a time. One in «Eliminati»
 * answers 409, unless the caller is «Ripristina» or «Elimina per sempre» (`trashed: true`).
 */
export async function lockedPost(
  tx: Tx,
  scope: PostScope,
  postId: string,
  opts: { trashed?: boolean } = {},
): Promise<PostRecord> {
  if (!isUuid(postId)) throw postNotFound()
  const post = await tx.posts.findForUpdate(scope, postId)
  if (!post) throw postNotFound()
  if (opts.trashed !== true) assertNotTrashed(post)
  return post
}

const resourceOf = (post: PostRecord) => ({
  organizationId: post.organizationId,
  workspaceId: post.workspaceId,
  ownerId: post.createdBy,
})

/** Its own draft (`post.draft`), or anyone's (`post.manage_others`, Manager and above). */
export const mayEditContent = (actor: OrgActor, post: PostRecord) =>
  can(actor, 'post.draft', resourceOf(post)) || can(actor, 'post.manage_others', resourceOf(post))

/** Schedule, back to draft, cancel: the Publisher on every post (`post.publish`). */
export const mayPublish = (actor: OrgActor, post: PostRecord) =>
  can(actor, 'post.publish', resourceOf(post))

/** A move the post's state does not allow (§9.3, P7). */
export function wrongState(
  status: PostStatus,
  action: 'schedule' | 'publishNow' | 'edit' | 'unschedule' | 'cancel' | 'delete',
) {
  const messages: Record<typeof action, Partial<Record<PostStatus, string>>> = {
    schedule: {
      scheduled: 'Il post è già programmato',
      cancelled: 'Il post è annullato: non si programma di nuovo',
    },
    publishNow: {
      scheduled: 'Il post è già programmato: riportalo in bozza per pubblicarlo subito',
      cancelled: 'Il post è annullato: non si pubblica',
    },
    edit: { cancelled: 'Il post è annullato: non si modifica' },
    unschedule: {
      draft: 'Il post è già una bozza',
      cancelled: 'Il post è annullato: non torna in bozza',
    },
    cancel: {
      draft: 'Una bozza non si annulla: eliminala',
      cancelled: 'Il post è già annullato',
    },
    delete: {
      scheduled: 'Un post programmato non si elimina: riportalo in bozza o annullalo prima',
    },
  }
  return new DomainError(
    'CONFLICT',
    messages[action][status] ?? 'Il post non si può modificare così',
  )
}

/** The instant of the post's day and time in its time zone; an impossible date is refused. */
export function scheduledAtOf(when: PostWhenInput, timeZone: string): Date | null {
  if (when === null) return null
  let resolved: ReturnType<typeof zonedToInstant>
  try {
    resolved = zonedToInstant(when.localDate, when.localTime, timeZone)
  } catch (error) {
    if (error instanceof DomainError && error.code === 'VALIDATION')
      throw new DomainError('VALIDATION', 'Questa data non esiste nel calendario', {
        field: 'when',
      })
    throw error
  }
  // an hour the clock change skips moves forward (D-49 a): the editor's checks said so
  return resolved.instant
}

/**
 * Every file and account of the content must be the workspace's (Review Focus 5): an id of
 * another workspace or agency is «non trovato», as an id that is no one's. A file deleted from
 * the library stays a file of the workspace, so a draft that holds it saves again; an account
 * taken off the client stays acceptable for the post that already had it.
 */
export async function assertReferences(
  tx: Tx,
  scope: PostScope,
  content: PostContent,
  current: PostRecord | null,
): Promise<void> {
  const coverId = content.cover?.source === 'image' ? content.cover.mediaId : null
  const mediaIds = [...content.mediaIds, ...(coverId === null ? [] : [coverId])]
  const media = await getMediaForPosts(tx, scope, mediaIds)
  if (mediaIds.some((id) => !media.has(id))) throw new DomainError('NOT_FOUND', 'File non trovato')
  const kept = new Set(current?.targets.map((t) => t.accountId) ?? [])
  const wanted = content.destinations.map((d) => d.accountId).filter((id) => !kept.has(id))
  const accounts = await getAccountsForRules(tx, scope, wanted)
  if (wanted.some((id) => !accounts.has(id)))
    throw new DomainError('NOT_FOUND', 'Account non trovato')
}

/** The content of a saved post, to merge a save that changes only some fields. */
export function contentOf(post: PostRecord, when: PostWhenInput): PostContent {
  return {
    type: post.type,
    mediaIds: post.mediaIds,
    cover: post.cover,
    caption: { common: post.caption, ...post.captionByPlatform },
    // an account a person cancelled on the page of the outcome is not scheduled again by a
    // save that does not name the destinations (a move in the calendar, review M1)
    destinations: post.targets
      .filter((t) => !t.cancelledInPanel)
      .map((t) => ({ accountId: t.accountId })),
    when,
    shareToFeed: post.options.shareToFeed,
    instagramCollaborators: post.instagramCollaborators,
    choices: post.options.choices,
  }
}

/** The text of each platform that has its own; the common one goes in `caption`. */
export function captionByPlatformOf(caption: PostCaption): PostRecord['captionByPlatform'] {
  return {
    ...(caption.instagram === undefined ? {} : { instagram: caption.instagram }),
    ...(caption.facebook === undefined ? {} : { facebook: caption.facebook }),
  }
}

/** The files and destinations of the content, each destination in the given state. */
export async function writeParts(
  tx: Tx,
  scope: PostScope,
  postId: string,
  content: PostContent,
  status: PostStatus,
): Promise<void> {
  // the cover sits on the first file: with no file there is nowhere to keep it
  await tx.posts.replaceMedia(scope, postId, content.mediaIds, content.cover)
  await tx.posts.replaceTargets(
    scope,
    postId,
    content.destinations.map((d) => ({ accountId: d.accountId, status, fingerprint: null })),
  )
}

/**
 * «con Claude» on the post (plan 10 Task M6): a change through an agent names it on the post, so
 * the calendar, the editor and the outcome show who helped. A post deleted for ever has no row.
 */
export async function markAgent(
  tx: Tx,
  actor: OrgActor,
  post: { id: string; workspaceId: string },
  request: RequestContext,
): Promise<void> {
  if (request.agent === undefined) return
  await tx.posts.markAgent(
    { organizationId: actor.organizationId, workspaceId: post.workspaceId },
    post.id,
    request.agent.via,
  )
}

export async function recordPost(
  tx: Tx,
  actor: OrgActor,
  action:
    | 'post.created'
    | 'post.updated'
    | 'post.scheduled'
    | 'post.unscheduled'
    | 'post.cancelled'
    | 'post.deleted'
    | 'post.trashed'
    | 'post.restored'
    | 'post.published_now',
  post: { id: string; workspaceId: string; scheduledAt?: Date | null },
  request: RequestContext,
) {
  // nothing of the text: it can name people. A post scheduled says for when, so the log reads
  // «ha programmato un post per ven 20 nov, 8:00» (screen 26)
  await markAgent(tx, actor, post, request)
  await tx.audit.record({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    ...auditOrigin(request),
    action,
    entity: 'post',
    entityId: post.id,
    workspaceId: post.workspaceId,
    ...(action === 'post.scheduled' && post.scheduledAt
      ? { data: { scheduledAt: post.scheduledAt.toISOString() } }
      : {}),
  })
  // D-143 punto 4: a post an agent or a token put on its way tells Owner and Admin, who chose to
  // know; posts of the same minute become one message («Gli agenti hanno programmato 12 post»)
  const byAgent = request.source !== undefined && request.source !== 'panel'
  if ((action === 'post.scheduled' || action === 'post.published_now') && byAgent)
    await tx.outbox.record({
      organizationId: actor.organizationId,
      type: 'agent.posts_scheduled',
      payload: { postId: post.id, workspaceId: post.workspaceId, userId: actor.userId },
    })
}

export interface PostsDeps {
  uow: UnitOfWork
  clock: Clock
  /** The publishing's jobs, sent after the commit (plan 07 P3), and the copies' wake-up. */
  queue: Pick<JobQueue, 'send'>
  logger: Logger
  /** The copies to publish asked for at the scheduling (Scelta 4). */
  ids: IdGenerator
  newPublicToken: () => string
  /** from the composition root (ADR 019): the checks of a scheduled post */
  platformRules: ReadonlyMap<Platform, PlatformRules>
  publishingHistory: PublishingHistory
}

/** A save: the version read, and the fields that change. */
export type UpdatePostInput = { workspaceId: string; version: number } & Partial<PostContent> & {
    /** the labels of the post, all of them (§11.7) */
    labelIds?: readonly string[]
  }

/**
 * The labels given, each once, all of the workspace: a label of another workspace or agency is
 * «non trovata» (Review Focus 5).
 */
export async function writeLabels(
  tx: Tx,
  scope: PostScope,
  postId: string,
  labelIds: readonly string[],
): Promise<void> {
  const wanted = [...new Set(labelIds)]
  const found = await tx.contentSettings.existingLabels(scope, wanted.filter(isUuid))
  if (wanted.some((id) => !found.has(id)))
    throw new DomainError('NOT_FOUND', 'Etichetta non trovata')
  await tx.posts.replaceLabels(scope, postId, wanted)
}

const whenOf = (post: PostRecord): PostWhenInput => {
  if (post.scheduledAt === null) return null
  const { localDate, localTime } = instantToZoned(post.scheduledAt, post.timezone)
  return { localDate, localTime }
}

/** The saved content with the fields of the save over it: a field left out stays. */
export function mergeContent(post: PostRecord, input: UpdatePostInput): PostContent {
  const saved = contentOf(post, whenOf(post))
  return {
    type: input.type ?? saved.type,
    mediaIds: input.mediaIds ?? saved.mediaIds,
    cover: input.cover === undefined ? saved.cover : input.cover,
    caption: input.caption ?? saved.caption,
    destinations: input.destinations ?? saved.destinations,
    when: input.when === undefined ? saved.when : input.when,
    shareToFeed: input.shareToFeed ?? saved.shareToFeed,
    instagramCollaborators: input.instagramCollaborators ?? saved.instagramCollaborators,
    choices: input.choices ?? saved.choices,
  }
}

/** The fields of the post row a save writes. */
export function changeOf(
  post: PostRecord,
  content: PostContent,
  by: string,
  status: PostStatus,
): PostChange {
  return {
    type: content.type,
    caption: content.caption.common,
    captionByPlatform: captionByPlatformOf(content.caption),
    scheduledAt: scheduledAtOf(content.when, post.timezone),
    status,
    options: { shareToFeed: content.shareToFeed, choices: [...content.choices] },
    instagramCollaborators: [...content.instagramCollaborators],
    scheduledBy: post.scheduledBy,
    updatedBy: by,
  }
}

/** The destinations the panel may still move (plan 07 P2): none is being published. */
const IN_PANEL_REACH = new Set<string>(['scheduled', 'preparing', 'ready', 'retrying', 'cancelled'])

/**
 * A post the panel changes as a scheduled one: scheduled, or in preparation with no destination
 * publishing or out yet (P2). Its state in the database may be one of the publishing. A
 * `scheduled` post is checked too (R6): one destination back to `scheduled` by «Riprova» next to
 * one already out was written as `scheduled` before the fix, and must never be moved again.
 */
export async function isScheduledForPanel(tx: Tx, post: PostRecord): Promise<boolean> {
  const status: string = post.status
  if (status !== 'scheduled' && status !== 'publishing') return false
  const targets = await tx.publishing.targetsOfPost(post.organizationId, post.id)
  return targets.every((t) => IN_PANEL_REACH.has(t.status))
}

/** The agency of the posts, as `assertActiveOrganization` reads it. */
export type AgencyOfPosts = Awaited<ReturnType<typeof assertActiveOrganization>>

const nextDay = (localDate: string) => {
  const [y, m, d] = localDate.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/** The agency's day of the instant, in the agency's time zone: the limit is the agency's. */
export function agencyDay(at: Date, timeZone: string) {
  const { localDate } = instantToZoned(at, timeZone)
  return {
    localDate,
    from: zonedToInstant(localDate, '00:00', timeZone).instant,
    to: zonedToInstant(nextDay(localDate), '00:00', timeZone).instant,
  }
}

/** `posts_per_day`: the scheduled posts of the agency on that day, this one left out. */
export async function assertDailyLimit(
  tx: Tx,
  organization: AgencyOfPosts,
  post: PostRecord,
  at: Date,
) {
  const limits = parseLimits(organization.limits)
  if (limits.posts_per_day === undefined) return
  const day = agencyDay(at, storedTimeZone(organization.settings))
  const count = await tx.posts.countScheduled(organization.id, day, post.id)
  const check = checkLimit(limits, 'posts_per_day', count)
  if (!check.ok)
    throw new DomainError(
      'LIMIT_REACHED',
      `L’agenzia ha già ${String(check.limit)} post programmati in quel giorno: è il massimo`,
      { limit: check.limit },
    )
}
