import {
  can,
  DomainError,
  formProfiles,
  isSelectable,
  profileLink,
  seesAllWorkspaces,
  type AccountHealth,
  type ConnectionKind,
  type ConnectionStatus,
  type OrgActor,
  type Platform,
  type ProfileLink,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { SocialAccountRecord } from '../ports/accounts.js'
import type { AuditAction } from '../ports/audit-log.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import {
  assertActiveOrganization,
  currentActor,
  lockVisibleWorkspace,
  recordAssignment,
  workspaceNotFound,
} from '../workspaces/index.js'
import { auditOrigin, type RequestContext } from '../request-context.js'

// «Account social» (spec §14.4) and the profiles of a workspace (§3), plan 03 Task 9. Owner and
// Admin see every account with its connection; everyone else only the accounts of the
// workspaces they work in, without anything of the connection.

/** An account as a workspace sees it: nothing of the connection that reaches it. */
export interface WorkspaceAccount {
  id: string
  platform: Platform
  externalId: string
  name: string
  username: string | null
  /** Feedway's copy of the picture (plan 04 Task 4); null: none yet. */
  avatarKey: string | null
  /** The key of the profile (§3). */
  pageId: string | null
  active: boolean
  /** null: never checked yet. */
  health: AccountHealth | null
  healthMessage: string | null
  /** Can be a destination of a post now (§8.4). */
  selectable: boolean
  quotaUsed: number | null
  quotaTotal: number | null
  quotaCheckedAt: Date | null
  lastSyncedAt: Date | null
}

/** A row of «Account social». */
export interface AccountListItem extends WorkspaceAccount {
  /** The workspaces it is assigned to, among those the actor sees. */
  workspaceIds: string[]
  /** Only for those who manage the connections (Owner, Admin); null for everyone else. */
  connection: { id: string; kind: ConnectionKind; status: ConnectionStatus } | null
  createdAt: Date
}

export interface WorkspaceProfile {
  /** `page:<pageId>` or `account:<id>`, stable for the same accounts. */
  key: string
  /** The profile in the address (§14.6): its Instagram account, or its only one. */
  id: string
  accounts: WorkspaceAccount[]
  /**
   * The posts of the workspace still to go out on its accounts: «Togli dal cliente» says how
   * many lose it (Matteo 11/12).
   */
  scheduledPosts: number
}

export const DEFAULT_ACCOUNTS_PAGE = 50
export const MAX_ACCOUNTS_PAGE = 100

const invalid = (field: string) => new DomainError('VALIDATION', 'Valore non valido', { field })
const accountNotFound = () => new DomainError('NOT_FOUND', 'Account non trovato')
const cannotAssign = () =>
  new DomainError('FORBIDDEN', 'Solo Owner e Admin possono assegnare gli account agli spazi')
const archivedConflict = () =>
  new DomainError('CONFLICT', 'Lo spazio è archiviato: non si può modificare')
const inactiveConflict = () =>
  new DomainError(
    'CONFLICT',
    'L’account non è più attivo su Meta: ricollegalo prima di assegnarlo a uno spazio',
  )

const workspaceAccountOf = (a: SocialAccountRecord): WorkspaceAccount => ({
  id: a.id,
  platform: a.platform,
  externalId: a.externalId,
  name: a.name,
  username: a.username,
  avatarKey: a.avatarKey,
  pageId: a.pageId,
  active: a.active,
  health: a.health,
  healthMessage: a.healthMessage,
  selectable: isSelectable(a),
  quotaUsed: a.quotaUsed,
  quotaTotal: a.quotaTotal,
  quotaCheckedAt: a.quotaCheckedAt,
  lastSyncedAt: a.lastSyncedAt,
})

/**
 * The accounts assigned to a workspace, by name, inactive ones included (they stay in the
 * workspace but cannot be chosen). For the other modules (posts, calendar): the caller has
 * already checked that the actor sees the workspace.
 */
export async function accountsOfWorkspace(
  tx: Tx,
  organizationId: string,
  workspaceId: string,
): Promise<WorkspaceAccount[]> {
  const records = await tx.accounts.list(organizationId, { workspaceIds: [workspaceId] })
  return records.map(workspaceAccountOf)
}

function validPage(input: { cursor?: string; limit?: number }) {
  const { cursor, limit = DEFAULT_ACCOUNTS_PAGE } = input
  if (cursor !== undefined && (typeof cursor !== 'string' || !isUuid(cursor)))
    throw invalid('cursor')
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_ACCOUNTS_PAGE
  )
    throw invalid('limit')
  return { cursor, limit }
}

/**
 * «Account social», a page at a time by id (plan 03 Task 9): Owner and Admin every account of
 * the agency, the others only those of their workspaces. The cursor is the id of the last
 * account of the page before.
 */
export async function listAccounts(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { cursor?: string; limit?: number },
): Promise<{ items: AccountListItem[]; nextCursor: string | null }> {
  const { cursor, limit } = validPage(input)
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const current = await currentActor(tx, actor)
    await assertActiveOrganization(tx, organizationId)
    const seesAll = seesAllWorkspaces(current)
    const visible = [...current.memberships.keys()]
    const records = await tx.accounts.listPage(organizationId, {
      ...(seesAll ? {} : { workspaceIds: visible }),
      ...(cursor === undefined ? {} : { afterId: cursor }),
      limit: limit + 1,
    })
    const page = records.slice(0, limit)
    const assigned = new Map<string, string[]>()
    for (const { accountId, workspaceId } of await tx.workspaceAccounts.listForAccounts(
      organizationId,
      page.map((a) => a.id),
    ))
      if (seesAll || current.memberships.has(workspaceId))
        assigned.set(accountId, [...(assigned.get(accountId) ?? []), workspaceId])
    const connections = can(current, 'accounts.manage', { organizationId })
      ? new Map((await tx.connections.list(organizationId)).map((c) => [c.id, c]))
      : null
    return {
      items: page.map((a) => {
        const c = connections?.get(a.connectionId)
        return {
          ...workspaceAccountOf(a),
          workspaceIds: assigned.get(a.id) ?? [],
          connection: c ? { id: c.id, kind: c.kind, status: c.status } : null,
          createdAt: a.createdAt,
        }
      }),
      nextCursor: records.length > limit ? (page.at(-1)?.id ?? null) : null,
    }
  })
}

/**
 * Runs `change` on an account of the agency and a workspace Owner or Admin may modify, the
 * workspace locked; archived ones refuse.
 */
async function changeAssignment(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  ids: { workspaceId: string; accountId: string },
  change: (tx: Tx, current: OrgActor, account: SocialAccountRecord) => Promise<boolean>,
  action: AuditAction,
  request: RequestContext,
): Promise<void> {
  const { organizationId } = actor
  if (!can(actor, 'workspace.accounts.assign', { organizationId })) throw cannotAssign()
  if (!isUuid(ids.workspaceId)) throw workspaceNotFound()
  await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const fresh = await currentActor(tx, actor)
    if (!can(fresh, 'workspace.accounts.assign', { organizationId })) throw cannotAssign()
    await assertActiveOrganization(tx, organizationId)
    const { workspace, actor: current } = await lockVisibleWorkspace(tx, fresh, ids.workspaceId)
    if (workspace.archivedAt !== null) throw archivedConflict()
    const account = isUuid(ids.accountId)
      ? await tx.accounts.findById(organizationId, ids.accountId)
      : null
    if (account === null) throw accountNotFound()
    // the same assignment again changes and records nothing
    if (!(await change(tx, current, account))) return
    await tx.audit.record({
      organizationId,
      actorId: current.userId,
      ...auditOrigin(request),
      action,
      entity: 'account',
      entityId: account.id,
      workspaceId: workspace.id,
    })
  })
}

/** Puts an active account of the agency into a workspace (spec §8.2, §14.4). */
export async function assignAccount(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string; accountId: string },
  request: RequestContext,
): Promise<void> {
  await changeAssignment(
    deps,
    actor,
    input,
    async (tx, current, account) => {
      if (!account.active) throw inactiveConflict()
      return tx.workspaceAccounts.assign(current.organizationId, input.workspaceId, account.id)
    },
    'account.assigned',
    request,
  )
}

/** Takes an account out of a workspace, inactive ones too. */
export async function unassignAccount(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string; accountId: string },
  request: RequestContext,
): Promise<void> {
  await changeAssignment(
    deps,
    actor,
    input,
    async (tx, current, account) => {
      if (
        !(await tx.workspaceAccounts.unassign(
          current.organizationId,
          input.workspaceId,
          account.id,
        ))
      )
        return false
      await takeOffAccounts(tx, current, input.workspaceId, [account.id], request)
      return true
    },
    'account.unassigned',
    request,
  )
}

/**
 * The posts still to go out on accounts just taken out of a client (Matteo 11/12): those going
 * out only there back to draft, the others without those destinations; the number touched.
 */
async function takeOffAccounts(
  tx: Tx,
  current: OrgActor,
  workspaceId: string,
  accountIds: string[],
  request: RequestContext,
): Promise<number> {
  if (accountIds.length === 0) return 0
  const scope = { organizationId: current.organizationId, workspaceId }
  const { drafted, cancelled } = await tx.posts.takeOffAccounts(scope, accountIds, current.userId)
  const record = (
    action: 'post.unscheduled' | 'post.target_cancelled',
    postId: string,
    data: Record<string, string>,
  ) =>
    tx.audit.record({
      organizationId: current.organizationId,
      actorId: current.userId,
      ...auditOrigin(request),
      action,
      entity: 'post',
      entityId: postId,
      workspaceId,
      data: { ...data, reason: 'account_unassigned' },
    })
  for (const postId of drafted) await record('post.unscheduled', postId, {})
  for (const { postId, accountId } of cancelled)
    await record('post.target_cancelled', postId, { accountId })
  return drafted.length + new Set(cancelled.map((c) => c.postId)).size
}

/** At most this many accounts on each side of one change: a few profiles' worth. */
export const MAX_PROFILE_CHANGE = 20

/**
 * The profiles of a client from its page (spec §14.7, plan 04 Task 6a): «Togli dal cliente»
 * (only `remove`), «Sostituisci profilo» (both) and «Aggiungi profilo» (only `add`), all in one
 * transaction, so a client is never left half changed. Owner and Admin only; an archived client
 * refuses; an account to add must be active. What is already as asked changes and records
 * nothing. The accounts taken out stay imported (they go back to «Sistemali» if in no client).
 */
export async function replaceClientAccounts(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string; remove: string[]; add: string[] },
  request: RequestContext,
): Promise<{ removed: number; added: number; unscheduled: number }> {
  const { organizationId } = actor
  if (!can(actor, 'workspace.accounts.assign', { organizationId })) throw cannotAssign()
  const remove = [...new Set(input.remove)]
  const add = [...new Set(input.add)]
  if (remove.length === 0 && add.length === 0) throw invalid('add')
  if (remove.length > MAX_PROFILE_CHANGE || !remove.every(isUuid)) throw invalid('remove')
  if (add.length > MAX_PROFILE_CHANGE || !add.every(isUuid)) throw invalid('add')
  if (add.some((id) => remove.includes(id))) throw invalid('add')
  if (!isUuid(input.workspaceId)) throw workspaceNotFound()
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const fresh = await currentActor(tx, actor)
    if (!can(fresh, 'workspace.accounts.assign', { organizationId })) throw cannotAssign()
    await assertActiveOrganization(tx, organizationId)
    const { workspace, actor: current } = await lockVisibleWorkspace(tx, fresh, input.workspaceId)
    if (workspace.archivedAt !== null) throw archivedConflict()
    for (const id of [...remove, ...add]) {
      const account = await tx.accounts.findById(organizationId, id)
      if (account === null) throw accountNotFound()
      if (add.includes(id) && !account.active) throw inactiveConflict()
    }
    const removed: string[] = []
    for (const id of remove)
      if (await tx.workspaceAccounts.unassign(organizationId, workspace.id, id)) {
        await recordAssignment(tx, current, 'account.unassigned', workspace.id, id, request)
        removed.push(id)
      }
    const unscheduled = await takeOffAccounts(tx, current, workspace.id, removed, request)
    let added = 0
    for (const id of add)
      if (await tx.workspaceAccounts.assign(organizationId, workspace.id, id)) {
        await recordAssignment(tx, current, 'account.assigned', workspace.id, id, request)
        added += 1
      }
    return { removed: removed.length, added, unscheduled }
  })
}

/**
 * The profiles of a workspace (§3), for whoever sees it: only its active accounts, so the other
 * half of a pair outside the workspace, or inactive, is never named. A workspace the actor does
 * not see is not found.
 */
export async function listProfiles(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string },
): Promise<WorkspaceProfile[]> {
  if (!isUuid(input.workspaceId)) throw workspaceNotFound()
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const current = await currentActor(tx, actor)
    await assertActiveOrganization(tx, organizationId)
    const workspace = await tx.workspaces.findVisibleById(current, input.workspaceId)
    if (!workspace || (!seesAllWorkspaces(current) && !current.memberships.has(input.workspaceId)))
      throw workspaceNotFound()
    const accounts = await accountsOfWorkspace(tx, organizationId, workspace.id)
    const waiting = await tx.posts.scheduledOnAccounts(
      { organizationId, workspaceId: workspace.id },
      accounts.map((a) => a.id),
    )
    return formProfiles(accounts).flatMap((p) => {
      const [first] = p.accounts
      if (!first) return []
      const ids = new Set(p.accounts.map((a) => a.id))
      const posts = new Set(waiting.filter((w) => ids.has(w.accountId)).map((w) => w.postId))
      return [{ key: p.key, id: first.id, accounts: p.accounts, scheduledPosts: posts.size }]
    })
  })
}

/** A profile as the row of a client shows it (spec §14.7): names, picture and its link. */
export interface ClientProfile {
  key: string
  accounts: {
    id: string
    platform: Platform
    name: string
    username: string | null
    avatarKey: string | null
  }[]
  link: ProfileLink
}

/**
 * «Clienti»: the profiles of every workspace the actor sees, by workspace id, from its active
 * accounts only (§3). Everyone sees the state of the link, nobody the connection itself; an
 * account in no visible workspace is never named.
 */
export async function clientProfiles(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
): Promise<Map<string, ClientProfile[]>> {
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) =>
    getClientProfiles(tx, await currentActor(tx, actor)),
  )
}

/**
 * The same inside the caller's transaction, for an actor already read again in it (the
 * «Da sistemare» of «Oggi», redesign R3).
 */
export async function getClientProfiles(
  tx: Tx,
  current: OrgActor,
): Promise<Map<string, ClientProfile[]>> {
  const { organizationId } = current
  const seesAll = seesAllWorkspaces(current)
  const accounts = await tx.accounts.list(
    organizationId,
    seesAll ? {} : { workspaceIds: [...current.memberships.keys()] },
  )
  const byWorkspace = new Map<string, Set<string>>()
  for (const { accountId, workspaceId } of await tx.workspaceAccounts.listForAccounts(
    organizationId,
    accounts.map((a) => a.id),
  ))
    if (seesAll || current.memberships.has(workspaceId))
      byWorkspace.set(workspaceId, (byWorkspace.get(workspaceId) ?? new Set()).add(accountId))
  const status = new Map(
    (await tx.connections.list(organizationId)).map((c) => [c.id, c.status] as const),
  )
  const profiles = new Map<string, ClientProfile[]>()
  for (const [workspaceId, ids] of byWorkspace)
    profiles.set(
      workspaceId,
      formProfiles(accounts.filter((a) => ids.has(a.id))).map((p) => ({
        key: p.key,
        accounts: p.accounts.map((a) => ({
          id: a.id,
          platform: a.platform,
          name: a.name,
          username: a.username,
          avatarKey: a.avatarKey,
        })),
        link: profileLink(
          p.accounts.map((a) => ({
            health: a.health,
            // an account always has its connection (foreign key)
            connectionStatus: status.get(a.connectionId) ?? 'revoked',
          })),
        ),
      })),
    )
  return profiles
}

/**
 * The inactive accounts still assigned to a visible client, by workspace id: Meta no longer
 * gives them (taken off the system user, the Page deleted). They are in no profile, so «Oggi»
 * and the client's page say them apart (test of 0.20.0, point 11).
 */
export async function getInactiveClientAccounts(
  tx: Tx,
  current: OrgActor,
): Promise<Map<string, { id: string; platform: Platform; name: string }[]>> {
  const { organizationId } = current
  const seesAll = seesAllWorkspaces(current)
  const inactive = (
    await tx.accounts.list(
      organizationId,
      seesAll ? {} : { workspaceIds: [...current.memberships.keys()] },
    )
  ).filter((a) => !a.active)
  const byWorkspace = new Map<string, { id: string; platform: Platform; name: string }[]>()
  if (inactive.length === 0) return byWorkspace
  const byId = new Map(inactive.map((a) => [a.id, a]))
  for (const { accountId, workspaceId } of await tx.workspaceAccounts.listForAccounts(
    organizationId,
    [...byId.keys()],
  )) {
    const a = byId.get(accountId)
    if (!a || !(seesAll || current.memberships.has(workspaceId))) continue
    const list = byWorkspace.get(workspaceId) ?? []
    list.push({ id: a.id, platform: a.platform, name: a.name })
    byWorkspace.set(workspaceId, list)
  }
  return byWorkspace
}

/**
 * The client's logo in its link and its print (plan 10 P11): the picture of its first profile
 * (the first with Instagram, else the first), as copied into the storage (`<key>.webp`). null:
 * no active profile with a picture; the link shows the client's name. Read without a person,
 * inside the caller's transaction scoped to the agency.
 */
export async function getClientLogoKey(
  tx: Tx,
  scope: { organizationId: string; workspaceId: string },
): Promise<string | null> {
  return (await getClientLogoAccount(tx, scope))?.avatarKey ?? null
}

/** Same, with the profile it comes from: the print from the panel asks for its picture (P5). */
export async function getClientLogoAccount(
  tx: Tx,
  scope: { organizationId: string; workspaceId: string },
): Promise<{ accountId: string; avatarKey: string } | null> {
  const accounts = (
    await tx.accounts.list(scope.organizationId, { workspaceIds: [scope.workspaceId] })
  ).filter((a) => a.active)
  const first = accounts.find((a) => a.platform === 'instagram') ?? accounts[0]
  return first?.avatarKey ? { accountId: first.id, avatarKey: first.avatarKey } : null
}
