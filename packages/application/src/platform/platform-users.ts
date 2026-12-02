import { DomainError, normalizeEmail } from '@app/domain'
import { endAgentConnections } from '../agents/index.js'
import { anonymizeUser, isUuid, ownedAgencyName, type AnonymizeDeps } from '../identity/index.js'
import type { JobQueue } from '../ports/job-queue.js'
import type { Mailer } from '../ports/mailer.js'
import type { Tx } from '../ports/tx.js'
import {
  assertPlatform,
  callerIsSystem,
  NO_REQUEST,
  platformAuthor,
  type PlatformCaller,
  type PlatformDeps,
  type PlatformRequest,
} from './platform-actor.js'

const userNotFound = () => new DomainError('NOT_FOUND', 'Utente non trovato')

type Deps = Pick<PlatformDeps, 'uow' | 'clock'>

/**
 * The recovery link after a "Non sono stato io" lock: shorter than the one-hour reset links, as
 * it reopens an account someone else may have used.
 */
export const ACCOUNT_RECOVERY_LINK_TTL_MS = 30 * 60_000

/** How the platform administrator checked the person's identity before giving the account back. */
export const IDENTITY_VERIFICATION_METHODS = [
  'phone_known_number',
  'in_person',
  'video_call',
] as const

export type IdentityVerificationMethod = (typeof IDENTITY_VERIFICATION_METHODS)[number]

export interface EnableInput {
  /** Required after a "Non sono stato io" lock: never free text, so nothing personal is logged. */
  identityVerification?: { method: IdentityVerificationMethod }
}

/** The Better Auth route that checks the token and opens `/reimposta?token=…`. */
const passwordResetLinkUrl = (panelUrl: string, token: string) =>
  new URL(
    `/api/auth/reset-password/${encodeURIComponent(token)}?callbackURL=${encodeURIComponent('/reimposta')}`,
    panelUrl,
  ).toString()

export interface EnableResult {
  /** `recovery_reissued`: active already, with a recovery pending; a new link replaces it. */
  status: 'enabled' | 'already_active' | 'recovery_reissued'
  /**
   * Only after a "Non sono stato io" lock: the old password no longer works. `email`: the link
   * is on its way to the account's address. `operator`: email is not configured, so the
   * operator (who controls the server anyway) hands it over on the channel used to check the
   * identity.
   */
  recovery: null | { channel: 'email' } | { channel: 'operator'; url: string }
}

export type EnableDeps = Pick<PlatformDeps, 'uow' | 'clock' | 'config'> & {
  queue: Pick<JobQueue, 'send'>
  mailer: Pick<Mailer, 'isConfigured'>
}

const isVerificationMethod = (value: unknown): value is IdentityVerificationMethod =>
  (IDENTITY_VERIFICATION_METHODS as readonly unknown[]).includes(value)

/** The account a CLI command names by its email. */
export async function platformUserIdByEmail(
  deps: Pick<PlatformDeps, 'uow'>,
  caller: PlatformCaller,
  email: string,
): Promise<string> {
  assertPlatform(caller, 'platform.users.manage')
  const normalized = normalizeEmail(email)
  if (normalized === null) throw userNotFound()
  return deps.uow.runAsSystem('platform: find an account', async (tx) => {
    await platformAuthor(tx, caller, { ip: null })
    const user = await tx.users.findByEmail(normalized)
    if (!user) throw userNotFound()
    return user.id
  })
}

/**
 * The account, locked until the commit. A platform administrator never acts on their own
 * account or on another administrator from the panel; the CLI (system) can, to recover one.
 */
async function targetUser(tx: Tx, caller: PlatformCaller, userId: string) {
  if (!isUuid(userId)) throw userNotFound()
  const user = await tx.users.findByIdForUpdate(userId)
  if (!user) throw userNotFound()
  if (!callerIsSystem(caller) && (user.id === caller.userId || user.platformRole === 'admin'))
    throw new DomainError('FORBIDDEN', 'Non puoi modificare questo account')
  return user
}

// Sessions are closed inside the transaction and again after the commit: a sign-in that read
// the account as active just before the commit would otherwise keep its new session.

/**
 * The person loses every agency at once (spec §10.4): account disabled, every session closed.
 * Memberships stay as each agency set them. Repeating it records nothing. Says what happened,
 * so the CLI never claims a change that did not take place.
 */
export async function disableUserEverywhere(
  deps: Deps,
  caller: PlatformCaller,
  userId: string,
  request: PlatformRequest = NO_REQUEST,
): Promise<'disabled' | 'already_disabled' | 'anonymized'> {
  assertPlatform(caller, 'platform.users.manage')
  const result = await deps.uow.runAsSystem('platform: disable an account', async (tx) => {
    const author = await platformAuthor(tx, caller, request)
    const user = await targetUser(tx, caller, userId)
    if (user.anonymizedAt !== null) return 'anonymized' as const
    const disabled = await tx.users.disable(userId, deps.clock.now())
    const sessionsClosed = await tx.sessions.deleteAllForUser(userId)
    const agentsEnded = (
      await endAgentConnections(tx, {
        filter: { userId },
        reason: 'member_disabled',
        actorId: author.actorId,
        at: deps.clock.now(),
        origin: { source: author.source, ip: author.ip },
      })
    ).length
    if (!disabled && sessionsClosed === 0 && agentsEnded === 0) return 'already_disabled' as const
    await tx.audit.record({
      organizationId: null,
      actorId: author.actorId,
      source: author.source,
      action: 'user.disabled',
      entity: 'user',
      entityId: userId,
      workspaceId: null,
      ip: author.ip,
      data: { scope: 'platform', sessionsClosed, agentsEnded },
    })
    return 'disabled' as const
  })
  if (result === 'disabled')
    await deps.uow.runAsSystem('platform: close late sessions', (tx) =>
      tx.sessions.deleteAllForUser(userId),
    )
  return result
}

/**
 * Gives the account back, also after a "Non sono stato io" lock. Lock links issued before
 * this moment stop working (`reactivatedAt`), so an old email cannot lock it again.
 * The agencies' own decisions (disabled memberships) stay. After a "Non sono stato io" lock the
 * administrator must say how the identity was checked on an independent channel; the old
 * password stops working and a one-use link (30 minutes) to choose a new one goes to the
 * account's own address, never to the operator unless email is not configured. Otherwise
 * credentials are untouched.
 */
export async function enableUserEverywhere(
  deps: EnableDeps,
  caller: PlatformCaller,
  userId: string,
  input: EnableInput = {},
  request: PlatformRequest = NO_REQUEST,
): Promise<EnableResult> {
  assertPlatform(caller, 'platform.users.manage')
  const method: unknown = input.identityVerification?.method
  if (method !== undefined && !isVerificationMethod(method))
    throw new DomainError('VALIDATION', 'Metodo di verifica dell’identità non valido')
  // read before the transaction: no network wait while the account row is locked
  const byEmail = await deps.mailer.isConfigured()
  return deps.uow.runAsSystem('platform: enable an account', async (tx): Promise<EnableResult> => {
    const author = await platformAuthor(tx, caller, request)
    const user = await targetUser(tx, caller, userId)
    if (user.anonymizedAt !== null)
      throw new DomainError('CONFLICT', 'Questo account è stato anonimizzato')
    // "Non sono stato io": the password may be in someone else's hands, and whoever asks to get
    // back in may be them. The administrator checks the identity on another channel first.
    const locked = user.securityLockedAt !== null
    if (locked && method === undefined)
      throw new DomainError(
        'VALIDATION',
        'L’account è stato bloccato con "Non sono stato io": riattivalo solo dopo aver verificato l’identità della persona su un canale indipendente (telefonata a un numero già noto, di persona, videochiamata) e indica quale',
      )
    const now = deps.clock.now()
    const enabled = await tx.users.enable(userId, now)
    // Active again but the recovery never finished (link lost or expired, a reset that failed
    // half-way): with the identity checked again, the old link goes and a new
    // one is issued.
    const pending =
      !enabled && locked && user.status === 'active' && !(await tx.credentials.hasPassword(userId))
    // a password set with the recovery link means the recovery is over, even if clearing the
    // mark failed then: the mark goes now and the new password stays
    if (!enabled && locked && !pending) await tx.users.clearSecurityLock(userId)
    const reissue = pending
    if (!enabled && !reissue) return { status: 'already_active' as const, recovery: null }
    if (locked)
      await tx.audit.record({
        organizationId: null,
        actorId: author.actorId,
        source: author.source,
        action: 'user.identity_verified',
        entity: 'user',
        entityId: userId,
        workspaceId: null,
        ip: author.ip,
        data: { method },
      })
    // a change of privileges: whatever session is left starts over (spec §15.2)
    const sessionsClosed = await tx.sessions.deleteAllForUser(userId)
    // The old password stops working in this same transaction and the person chooses a new one
    // with the link. Passkeys and the authenticator app go too: the intruder may
    // have added them; whoever needs a second factor sets it up again at the next sign-in.
    const passwordCleared = locked && (await tx.credentials.removePassword(userId))
    const removed = locked ? await tx.credentials.removeSecondFactors(userId) : null
    // the previous recovery link and whatever else was pending
    if (locked) await tx.credentials.revokePendingTokens(userId)
    if (enabled)
      await tx.audit.record({
        organizationId: null,
        actorId: author.actorId,
        source: author.source,
        action: 'user.enabled',
        entity: 'user',
        entityId: userId,
        workspaceId: null,
        ip: author.ip,
        data: {
          scope: 'platform',
          sessionsClosed,
          passwordCleared,
          resetLinkIssued: locked,
          ...(removed ? { passkeysRemoved: removed.passkeys, totpRemoved: removed.totp } : {}),
        },
      })
    if (!locked) return { status: 'enabled' as const, recovery: null }
    const recovery = await sendRecoveryLink(tx, deps, author, userId, {
      now,
      byEmail,
      reissued: reissue,
      reason: 'reactivated',
    })
    return { status: reissue ? ('recovery_reissued' as const) : ('enabled' as const), recovery }
  })
}

/** The 30-minute link to choose a new password, to the account's address or to the operator. */
async function sendRecoveryLink(
  tx: Tx,
  deps: EnableDeps,
  author: Awaited<ReturnType<typeof platformAuthor>>,
  userId: string,
  opts: { now: Date; byEmail: boolean; reissued: boolean; reason: 'reactivated' | 'recovered' },
): Promise<NonNullable<EnableResult['recovery']>> {
  const expiresAt = new Date(opts.now.getTime() + ACCOUNT_RECOVERY_LINK_TTL_MS)
  const url = passwordResetLinkUrl(
    deps.config.panelUrl,
    await tx.credentials.issueAccountRecovery(userId, expiresAt),
  )
  const channel = opts.byEmail ? 'email' : 'operator'
  await tx.audit.record({
    organizationId: null,
    actorId: author.actorId,
    source: author.source,
    action: 'auth.recovery_link_sent',
    entity: 'user',
    entityId: userId,
    workspaceId: null,
    ip: author.ip,
    data: opts.reissued ? { channel, reissued: true } : { channel },
  })
  if (!opts.byEmail) return { channel: 'operator', url }
  // Queued before the commit: if it fails, nothing changes and the operator retries; the
  // handler waits for the commit (it retries until the account is active).
  await deps.queue.send('identity.account_recovery_email', {
    userId,
    url,
    expiresAt: expiresAt.toISOString(),
    ...(opts.reason === 'recovered' ? { reason: 'recovered' as const } : {}),
  })
  return { channel: 'email' }
}

export interface RecoverInput {
  /** Always required: never free text, so nothing personal is logged. */
  identityVerification: { method: IdentityVerificationMethod }
}

/**
 * Someone with no way in left (the only passkey lost, an activation that never got one): after
 * the platform administrator checked the identity on an independent channel, every way in goes
 * (password, passkeys, authenticator app and codes, sessions, pending links, agents and personal
 * tokens) and a 30-minute link to choose a new password goes to the account's address, as after
 * "Non sono stato io".
 * The recovery stays pending until the new password (the lock mark, see `enableUserEverywhere`);
 * run again, it revokes the previous link and issues a new one.
 */
export async function recoverUserAccess(
  deps: EnableDeps,
  caller: PlatformCaller,
  userId: string,
  input: RecoverInput,
  request: PlatformRequest = NO_REQUEST,
): Promise<{ recovery: NonNullable<EnableResult['recovery']> }> {
  assertPlatform(caller, 'platform.users.manage')
  const method: unknown = (input as Partial<RecoverInput>).identityVerification?.method
  if (!isVerificationMethod(method))
    throw new DomainError(
      'VALIDATION',
      'Recupera l’accesso solo dopo aver verificato l’identità della persona su un canale indipendente (telefonata a un numero già noto, di persona, videochiamata) e indica quale',
    )
  // read before the transaction: no network wait while the account row is locked
  const byEmail = await deps.mailer.isConfigured()
  return deps.uow.runAsSystem('platform: recover the access to an account', async (tx) => {
    const author = await platformAuthor(tx, caller, request)
    const user = await targetUser(tx, caller, userId)
    if (user.anonymizedAt !== null)
      throw new DomainError('CONFLICT', 'Questo account è stato anonimizzato')
    if (user.status !== 'active')
      throw new DomainError('CONFLICT', 'L’account è disattivato: riattivalo con enable-user')
    const now = deps.clock.now()
    const pending = user.securityLockedAt !== null
    // the mark keeps "Password dimenticata" closed until the new password is chosen
    await tx.users.markSecurityLocked(userId, now)
    await tx.audit.record({
      organizationId: null,
      actorId: author.actorId,
      source: author.source,
      action: 'user.identity_verified',
      entity: 'user',
      entityId: userId,
      workspaceId: null,
      ip: author.ip,
      data: { method },
    })
    const sessionsClosed = await tx.sessions.deleteAllForUser(userId)
    const passwordCleared = await tx.credentials.removePassword(userId)
    const removed = await tx.credentials.removeSecondFactors(userId)
    await tx.credentials.revokePendingTokens(userId)
    // whoever took the account keeps no way in through an agent or a personal token either
    await endAgentConnections(tx, {
      filter: { userId },
      reason: 'security_lock',
      actorId: author.actorId,
      at: now,
      origin: { source: author.source, ip: author.ip },
    })
    await tx.audit.record({
      organizationId: null,
      actorId: author.actorId,
      source: author.source,
      action: 'user.access_reset',
      entity: 'user',
      entityId: userId,
      workspaceId: null,
      ip: author.ip,
      data: {
        sessionsClosed,
        passwordCleared,
        passkeysRemoved: removed.passkeys,
        totpRemoved: removed.totp,
      },
    })
    const recovery = await sendRecoveryLink(tx, deps, author, userId, {
      now,
      byEmail,
      reissued: pending,
      reason: 'recovered',
    })
    return { recovery }
  })
}

/**
 * The platform anonymizes an account on the person's request (spec §15.7), with the same rule
 * as "Elimina il mio account": nobody who owns an agency (SOLE_OWNER). Repeatable: a run that
 * stopped half-way completes; an account already anonymized only runs the modules' handlers
 * again. `already_anonymized` says so, so the CLI never claims a change that did not happen.
 */
export async function anonymizeUserByPlatform(
  deps: AnonymizeDeps,
  caller: PlatformCaller,
  userId: string,
  request: PlatformRequest = NO_REQUEST,
): Promise<'anonymized' | 'already_anonymized'> {
  assertPlatform(caller, 'platform.users.manage')
  const already = await deps.uow.runAsSystem('platform: check an anonymization', async (tx) => {
    await platformAuthor(tx, caller, request)
    const user = await targetUser(tx, caller, userId)
    if (user.anonymizedAt !== null) return true
    const agency = await ownedAgencyName(tx, userId)
    if (agency !== null)
      throw new DomainError(
        'SOLE_OWNER',
        `È l’Owner di ${agency}: prima la proprietà passa a un Admin dalla pagina Utenti`,
      )
    return false
  })
  await anonymizeUser(deps, { userId, source: 'system', ip: request.ip })
  // recorded once, also when an earlier run stopped after the account was anonymized
  await deps.uow.runAsSystem('platform: record an anonymization', async (tx) => {
    const author = await platformAuthor(tx, caller, request)
    const entry = { organizationId: null, action: 'user.anonymized', entityId: userId } as const
    if (await tx.audit.exists({ ...entry, source: author.source })) return
    await tx.audit.record({
      ...entry,
      actorId: author.actorId,
      source: author.source,
      entity: 'user',
      workspaceId: null,
      ip: author.ip,
      data: {},
    })
  })
  return already ? 'already_anonymized' : 'anonymized'
}
