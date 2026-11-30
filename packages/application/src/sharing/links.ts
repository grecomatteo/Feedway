import {
  DomainError,
  SHARE_LINKS_PER_WORKSPACE,
  addDays,
  can,
  checkShareLabel,
  checkShareLinkOptions,
  checkSharePassword,
  instantToZoned,
  isLocalDate,
  newShareToken,
  shareLinkState,
  storedTimeZone,
  zonedToInstant,
  type OrgActor,
  type ShareLinkOptions,
  type ShareLinkState,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { PasswordHasher } from '../ports/password-hasher.js'
import type { RandomSource } from '../ports/random.js'
import type { ShareLinkChange, ShareLinkRecord, ShareLinkScope } from '../ports/share-links.js'
import type { TokenService } from '../ports/token-service.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import {
  assertActiveOrganization,
  currentActor,
  lockVisibleWorkspace,
  workspaceNotFound,
} from '../workspaces/index.js'
import { auditOrigin, type RequestContext } from '../request-context.js'

// The client's links (spec §11.10, plan 10 Task 4). Who manages the client creates, changes and
// revokes them (`share_link.manage`, Owner, Admin and Manager); the token is shown once, at the
// creation, as a key (Scelta 2): the database keeps only its SHA-256. Every change is in the
// activity log, never with the token or the password.

export interface ShareLinkDto {
  id: string
  workspaceId: string
  label: string
  options: ShareLinkOptions
  /** whether the link asks for a password (never the password itself) */
  locked: boolean
  /** the last day the link opens, in the agency's zone; null: no expiry */
  expiresOn: string | null
  /** the instant it stops opening: the start of the day after `expiresOn` */
  expiresAt: string | null
  revokedAt: string | null
  state: ShareLinkState
  /** openings, counted at most once a minute */
  viewCount: number
  lastViewedAt: string | null
  createdAt: string
}

/** Only at the creation: the address to send, with the token in it. */
export interface CreatedShareLinkDto extends ShareLinkDto {
  url: string
}

export interface ShareLinkDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  tokens: Pick<TokenService, 'hash'>
  random: RandomSource
  passwords: Pick<PasswordHasher, 'hash'>
  /** PUBLIC_URL; null: the public host is off and no link can be sent */
  publicUrl: URL | null
}

export const shareLinkNotFound = () => new DomainError('NOT_FOUND', 'Link non trovato')

const forbidden = () =>
  new DomainError('FORBIDDEN', 'I link per il cliente li crea e li cambia chi gestisce il cliente')

/**
 * The client of the request for who manages its links, with the agency's zone. A client not
 * seen is «not found»; one seen without `share_link.manage` is forbidden. A write needs the
 * agency active and, but for a revocation, the client not archived; a creation or a change
 * locks the client, so two
 * at once count the active links one after the other.
 */
async function openLinks(
  tx: Tx,
  actor: OrgActor,
  workspaceId: string,
  opts: { write: 'create' | 'change' | 'revoke' | null },
): Promise<{ current: OrgActor; scope: ShareLinkScope; timeZone: string }> {
  if (!isUuid(workspaceId)) throw workspaceNotFound()
  const { organizationId } = actor
  const organization =
    opts.write === null
      ? await tx.organizations.findById(organizationId)
      : await assertActiveOrganization(tx, organizationId)
  if (!organization) throw workspaceNotFound()
  let current = await currentActor(tx, actor)
  const scope = { organizationId, workspaceId }
  let archived: boolean
  if (opts.write === 'create') {
    const locked = await lockVisibleWorkspace(tx, current, workspaceId)
    current = locked.actor
    archived = locked.workspace.archivedAt !== null
  } else {
    const workspace = await tx.workspaces.findVisibleById(current, workspaceId)
    if (!workspace) throw workspaceNotFound()
    archived = workspace.archivedAt !== null
  }
  if (!can(current, 'share_link.manage', scope)) throw forbidden()
  if (opts.write === 'change' || opts.write === 'revoke') {
    // waits for an archiving under way, as the other changes of a client
    const shared = await tx.workspaces.findForShare(organizationId, workspaceId)
    archived = !shared || shared.archivedAt !== null
  }
  // a revocation only narrows who sees the client: it goes through on an archived client too,
  // so an ended contract leaves no link to come back if the client is restored
  if ((opts.write === 'create' || opts.write === 'change') && archived)
    throw new DomainError('CONFLICT', 'Il cliente è archiviato: i suoi link non si cambiano')
  return { current, scope, timeZone: storedTimeZone(organization.settings) }
}

function toDto(link: ShareLinkRecord, now: Date, timeZone: string): ShareLinkDto {
  return {
    id: link.id,
    workspaceId: link.workspaceId,
    label: link.label,
    options: { ...link.options },
    locked: link.passwordHash !== null,
    expiresOn:
      link.expiresAt === null
        ? null
        : addDays(instantToZoned(link.expiresAt, timeZone).localDate, -1),
    expiresAt: link.expiresAt?.toISOString() ?? null,
    revokedAt: link.revokedAt?.toISOString() ?? null,
    state: shareLinkState(link, now),
    viewCount: link.viewCount,
    lastViewedAt: link.lastViewedAt?.toISOString() ?? null,
    createdAt: link.createdAt.toISOString(),
  }
}

const tooManyLinks = () =>
  new DomainError(
    'CONFLICT',
    `Un cliente può avere al massimo ${String(SHARE_LINKS_PER_WORKSPACE)} link attivi: revocane uno`,
    { reason: 'share_links_limit' },
  )

const invalid = (field: string, message: string) =>
  new DomainError('VALIDATION', message, { field })

function checkedLabel(raw: string): string {
  const label = checkShareLabel(raw)
  if (!label.ok) throw invalid('label', 'Dai al link un nome da 1 a 60 caratteri, come «Per Marco»')
  return label.value
}

function checkedOptions(raw: Readonly<Record<string, unknown>>, base?: ShareLinkOptions) {
  const options = checkShareLinkOptions(raw, base)
  if (!options.ok)
    throw invalid(
      `options.${options.field}`,
      'Scegli le opzioni del link tra quelle proposte: per i giorni 30, 60 o 90',
    )
  return options.value
}

async function hashedPassword(
  deps: Pick<ShareLinkDeps, 'passwords'>,
  raw: string,
): Promise<string> {
  if (!checkSharePassword(raw))
    throw invalid('password', 'La password del link va da 8 a 128 caratteri')
  return deps.passwords.hash(raw)
}

/**
 * The instant a link stops opening: the start of the day after `expiresOn`, in the agency's
 * zone (D-58). A day already over is refused.
 */
function expiryOf(expiresOn: string | null, timeZone: string, now: Date): Date | null {
  if (expiresOn === null) return null
  if (!isLocalDate(expiresOn)) throw invalid('expiresOn', 'Scegli il giorno della scadenza')
  const at = zonedToInstant(addDays(expiresOn, 1), '00:00', timeZone).instant
  if (at.getTime() <= now.getTime()) throw invalid('expiresOn', 'La scadenza va da oggi in poi')
  return at
}

function record(
  tx: Tx,
  actor: OrgActor,
  scope: ShareLinkScope,
  action:
    | 'share_link.created'
    | 'share_link.updated'
    | 'share_link.password_changed'
    | 'share_link.revoked',
  linkId: string,
  request: RequestContext,
  data?: Record<string, unknown>,
) {
  return tx.audit.record({
    organizationId: scope.organizationId,
    actorId: actor.userId,
    ...auditOrigin(request),
    action,
    entity: 'share_link',
    entityId: linkId,
    workspaceId: scope.workspaceId,
    ...(data === undefined ? {} : { data }),
  })
}

export async function listShareLinks(
  deps: Pick<ShareLinkDeps, 'uow' | 'clock' | 'publicUrl'>,
  actor: OrgActor,
  input: { workspaceId: string },
): Promise<{ publicUrlConfigured: boolean; items: ShareLinkDto[] }> {
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { scope, timeZone } = await openLinks(tx, actor, input.workspaceId, { write: null })
      const now = deps.clock.now()
      return {
        publicUrlConfigured: deps.publicUrl !== null,
        items: (await tx.shareLinks.list(scope)).map((l) => toDto(l, now, timeZone)),
      }
    },
  )
}

export async function createShareLink(
  deps: ShareLinkDeps,
  actor: OrgActor,
  input: {
    workspaceId: string
    label: string
    options?: Readonly<Record<string, unknown>>
    password?: string | null
    expiresOn?: string | null
  },
  request: RequestContext = { ip: null },
): Promise<CreatedShareLinkDto> {
  const publicUrl = deps.publicUrl
  const label = checkedLabel(input.label)
  const options = checkedOptions(input.options ?? {})
  const passwordHash =
    input.password === undefined || input.password === null
      ? null
      : await hashedPassword(deps, input.password)
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope, timeZone } = await openLinks(tx, actor, input.workspaceId, {
        write: 'create',
      })
      if (publicUrl === null)
        throw new DomainError(
          'CONFLICT',
          'L’indirizzo pubblico non è configurato: il link non si potrebbe aprire',
          { reason: 'public_url_missing' },
        )
      const now = deps.clock.now()
      const expiresAt = expiryOf(input.expiresOn ?? null, timeZone, now)
      if ((await tx.shareLinks.countActive(scope, now)) >= SHARE_LINKS_PER_WORKSPACE)
        throw tooManyLinks()
      const token = newShareToken((n) => deps.random.bytes(n))
      const link = await tx.shareLinks.create({
        id: deps.ids.newId(),
        ...scope,
        tokenHash: deps.tokens.hash(token),
        label,
        createdBy: current.userId,
        options,
        passwordHash,
        expiresAt,
      })
      await record(tx, current, scope, 'share_link.created', link.id, request)
      return {
        ...toDto(link, now, timeZone),
        url: new URL(`/share/${token}`, publicUrl).toString(),
      }
    },
  )
}

export async function updateShareLink(
  deps: Pick<ShareLinkDeps, 'uow' | 'clock' | 'passwords'>,
  actor: OrgActor,
  input: {
    workspaceId: string
    linkId: string
    label?: string
    options?: Readonly<Record<string, unknown>>
    /** null removes it */
    password?: string | null
    expiresOn?: string | null
  },
  request: RequestContext = { ip: null },
): Promise<ShareLinkDto> {
  const label = input.label === undefined ? undefined : checkedLabel(input.label)
  const passwordHash =
    input.password === undefined || input.password === null
      ? input.password
      : await hashedPassword(deps, input.password)
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope, timeZone } = await openLinks(tx, actor, input.workspaceId, {
        write: 'create',
      })
      if (!isUuid(input.linkId)) throw shareLinkNotFound()
      const link = await tx.shareLinks.findForUpdate(scope, input.linkId)
      if (!link) throw shareLinkNotFound()
      if (link.revokedAt !== null)
        throw new DomainError('CONFLICT', 'Il link è stato revocato: creane uno nuovo', {
          reason: 'share_link_revoked',
        })
      const now = deps.clock.now()
      const change: ShareLinkChange = {}
      const fields: string[] = []
      if (label !== undefined && label !== link.label) {
        change.label = label
        fields.push('label')
      }
      if (input.options !== undefined) {
        const options = checkedOptions(input.options, link.options)
        if (JSON.stringify(options) !== JSON.stringify(link.options)) {
          change.options = options
          fields.push('options')
        }
      }
      if (input.expiresOn !== undefined) {
        const expiresAt = expiryOf(input.expiresOn, timeZone, now)
        if (expiresAt?.getTime() !== link.expiresAt?.getTime()) {
          change.expiresAt = expiresAt
          fields.push('expiresOn')
        }
      }
      // a new password, even the same one, closes the sessions open with the old (P3)
      const passwordChanged =
        passwordHash !== undefined && !(passwordHash === null && link.passwordHash === null)
      if (passwordChanged) change.passwordHash = passwordHash
      if (fields.length === 0 && !passwordChanged) return toDto(link, now, timeZone)
      // an expired link given a later day comes back: it counts as a new one for the limit
      if (
        change.expiresAt !== undefined &&
        shareLinkState(link, now) === 'expired' &&
        shareLinkState({ ...link, expiresAt: change.expiresAt }, now) === 'active' &&
        (await tx.shareLinks.countActive(scope, now)) >= SHARE_LINKS_PER_WORKSPACE
      )
        throw tooManyLinks()
      if (!(await tx.shareLinks.update(scope, link.id, change))) throw shareLinkNotFound()
      if (fields.length > 0)
        await record(tx, current, scope, 'share_link.updated', link.id, request, { fields })
      if (passwordChanged)
        await record(tx, current, scope, 'share_link.password_changed', link.id, request, {
          removed: passwordHash === null,
        })
      const updated = await tx.shareLinks.find(scope, link.id)
      if (!updated) throw shareLinkNotFound()
      return toDto(updated, now, timeZone)
    },
  )
}

/** Closes the link at once: the page, its pictures and its videos, from the next request. */
export async function revokeShareLink(
  deps: Pick<ShareLinkDeps, 'uow' | 'clock'>,
  actor: OrgActor,
  input: { workspaceId: string; linkId: string },
  request: RequestContext = { ip: null },
): Promise<ShareLinkDto> {
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope, timeZone } = await openLinks(tx, actor, input.workspaceId, {
        write: 'revoke',
      })
      if (!isUuid(input.linkId)) throw shareLinkNotFound()
      const now = deps.clock.now()
      // revoked twice is revoked once: the second asks nothing and records nothing
      if (await tx.shareLinks.revoke(scope, input.linkId, now))
        await record(tx, current, scope, 'share_link.revoked', input.linkId, request)
      const link = await tx.shareLinks.find(scope, input.linkId)
      if (!link) throw shareLinkNotFound()
      return toDto(link, now, timeZone)
    },
  )
}
