import {
  can,
  DomainError,
  logoUrl,
  parseLimits,
  checkOrganizationName,
  checkPrivacySettings,
  storedPrivacySettings,
  storedTimeZone,
  storedPostFolders,
  isListedTimeZone,
  isModuleEnabled,
  type OrganizationPrivacySettings,
  type OrgActor,
  type OrgRole,
  type TwoFactorPolicy,
} from '@app/domain'
import { assertRecentReauth } from '../identity/index.js'
import type { AuthSessionInfo } from '../ports/auth.js'
import type { Clock } from '../ports/clock.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { auditOrigin, type RequestContext } from '../request-context.js'

export interface OrganizationsDeps {
  uow: UnitOfWork
  clock: Clock
  config: {
    /** REQUIRE_2FA: an agency may ask more, never less. */
    require2fa: TwoFactorPolicy
  }
}

/** An agency in the switcher. */
export interface MyOrganization {
  id: string
  slug: string
  name: string
  role: OrgRole
  /** A suspended agency is listed, so the panel can say why it does not open. */
  status: 'active' | 'suspended'
  /** The 256 px logo in the panel; null: the initials. */
  logoUrl: string | null
  /** IANA, the agency's zone (D-58), read by every member (D-78) */
  timezone: string
  /** The modules the agency uses (plan 09 P2): the menu shows only theirs */
  modules: { plan: boolean; insights: boolean }
}

/** The agencies where the person has an active membership (spec §6.5, switcher). */
export async function listMyOrganizations(
  deps: { uow: UnitOfWork },
  user: { userId: string },
): Promise<MyOrganization[]> {
  const { userId } = user
  return deps.uow.run({ userId }, async (tx) => {
    const me = await tx.users.findById(userId)
    if (!me || me.status !== 'active' || me.anonymizedAt !== null) return []
    return (await tx.orgMembers.listForUser(userId))
      .filter((m) => m.status === 'active')
      .map((m) => ({
        id: m.organizationId,
        slug: m.slug,
        name: m.name,
        role: m.role,
        status: m.organizationStatus,
        logoUrl: logoUrl(m.slug, m.logoKey),
        timezone: storedTimeZone({ timezone: m.timezone }),
        modules: {
          plan: isModuleEnabled({ modules: m.modules }, 'plan'),
          insights: isModuleEnabled({ modules: m.modules }, 'insights'),
        },
      }))
  })
}

export interface OrganizationSettingsDto {
  id: string
  name: string
  slug: string
  /** The agency's own rule; null keeps the platform's. */
  require2fa: TwoFactorPolicy | null
  platformRequire2fa: TwoFactorPolicy
  /** The controller data of the privacy notice; null until the Owner fills it in. */
  privacy: OrganizationPrivacySettings | null
  /** The space its clients' files take (§11.1 point 7) and its `storage_bytes`; null: none. */
  storage: { usedBytes: number; limitBytes: number | null }
  /** IANA: the time zone of its new posts (D-58) */
  timezone: string
  /** A folder in the client's library for every post that goes out (prova 0.19.0, 2.3b) */
  postFolders: boolean
}

const TWO_FACTOR_POLICIES: readonly TwoFactorPolicy[] = ['admins', 'all']

/** As `listForUser` reads it: a value we do not know counts as the strictest. */
function storedPolicy(settings: Record<string, unknown>): TwoFactorPolicy | null {
  const value = settings.require2fa
  if (value === undefined || value === null) return null
  return value === 'admins' ? 'admins' : 'all'
}

const notFound = () => new DomainError('NOT_FOUND', 'Agenzia non trovata')

/** Owner and Admin (read only) see the agency's settings (spec §10.2). */
export async function getOrganizationSettings(
  deps: Pick<OrganizationsDeps, 'uow' | 'config'>,
  actor: OrgActor,
): Promise<OrganizationSettingsDto> {
  const { organizationId } = actor
  if (!can(actor, 'organization.settings.view', { organizationId }))
    throw new DomainError('FORBIDDEN', 'Non hai i permessi per vedere le impostazioni')
  const { organization, used } = await deps.uow.run(
    { organizationId, userId: actor.userId },
    async (tx) => ({
      organization: await tx.organizations.findById(organizationId),
      used: await tx.media.storageUsed(organizationId, null),
    }),
  )
  if (!organization) throw notFound()
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    require2fa: storedPolicy(organization.settings),
    platformRequire2fa: deps.config.require2fa,
    privacy: storedPrivacySettings(organization.settings),
    timezone: storedTimeZone(organization.settings),
    postFolders: storedPostFolders(organization.settings),
    storage: {
      usedBytes: used.organization,
      limitBytes: parseLimits(organization.limits).storage_bytes ?? null,
    },
  }
}

export interface OrganizationSettingsInput {
  name?: string
  require2fa?: TwoFactorPolicy
  /** null removes the controller data */
  privacy?: { controllerName: string; contactEmail: string; extraText?: string } | null
  /** IANA; the posts already written keep theirs (D-58) */
  timezone?: string
  /** the posts already out keep their files where they are */
  postFolders?: boolean
}

const PRIVACY_PROBLEMS = {
  'privacy.controllerName': 'Il titolare va da 2 a 200 caratteri, senza link',
  'privacy.contactEmail': 'Scrivi un indirizzo email valido',
  'privacy.extraText':
    'Il testo aggiuntivo può avere al massimo 2000 caratteri, senza caratteri nascosti',
} as const

const cannotManage = () =>
  new DomainError('FORBIDDEN', 'Solo l’Owner può cambiare le impostazioni dell’agenzia')

/**
 * Only the Owner, with a recent reauth (spec §15.2). The 2FA rule never goes below the
 * platform's. Raising it closes no session: whoever lacks the second factor is asked for it
 * on the next request (`second_factor_required`). The slug never changes: links depend on it.
 */
export async function updateOrganizationSettings(
  deps: OrganizationsDeps,
  actor: OrgActor,
  session: AuthSessionInfo,
  input: OrganizationSettingsInput,
  request: RequestContext,
): Promise<void> {
  if (session.userId !== actor.userId)
    throw new DomainError('UNAUTHENTICATED', 'Sessione scaduta: accedi di nuovo')
  const { organizationId } = actor
  if (!can(actor, 'organization.settings.manage', { organizationId })) throw cannotManage()

  let name: string | undefined
  if (input.name !== undefined) {
    const valid = checkOrganizationName(input.name)
    if (!valid.ok)
      throw new DomainError(
        'VALIDATION',
        valid.reason === 'LENGTH'
          ? 'Il nome dell’agenzia va da 2 a 80 caratteri'
          : 'Il nome dell’agenzia non può contenere link o caratteri speciali',
        { field: 'name' },
      )
    name = valid.value
  }
  const { require2fa } = input
  if (require2fa !== undefined) {
    if (!(TWO_FACTOR_POLICIES as readonly string[]).includes(require2fa))
      throw new DomainError('VALIDATION', 'Valore non valido', { field: 'require2fa' })
    if (deps.config.require2fa === 'all' && require2fa !== 'all')
      throw new DomainError(
        'VALIDATION',
        'La piattaforma chiede la verifica in due passaggi a tutti: l’agenzia non può chiedere meno',
        { field: 'require2fa' },
      )
  }
  let privacy: OrganizationPrivacySettings | null | undefined =
    input.privacy === null ? null : undefined
  if (input.privacy !== undefined && input.privacy !== null) {
    const valid = checkPrivacySettings(input.privacy)
    if (!valid.ok)
      throw new DomainError('VALIDATION', PRIVACY_PROBLEMS[valid.field], { field: valid.field })
    privacy = valid.value
  }
  const { timezone } = input
  if (timezone !== undefined && !isListedTimeZone(timezone))
    throw new DomainError('VALIDATION', 'Scegli un fuso orario dell’elenco', { field: 'timezone' })
  assertRecentReauth(session, deps.clock.now())

  await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    // the role is read again: a change since the actor was resolved must not pass
    const membership = await tx.orgMembers.find(organizationId, actor.userId)
    if (
      membership?.status !== 'active' ||
      !can({ ...actor, orgRole: membership.role }, 'organization.settings.manage', {
        organizationId,
      })
    )
      throw cannotManage()
    const organization = await tx.organizations.findByIdForUpdate(organizationId)
    if (!organization) throw notFound()
    if (organization.status !== 'active')
      throw new DomainError('ORGANIZATION_SUSPENDED', 'Questa agenzia è sospesa')

    const current = storedPolicy(organization.settings)
    const fields: string[] = []
    if (name !== undefined && name !== organization.name) fields.push('name')
    const policyChanged = require2fa !== undefined && require2fa !== current
    if (policyChanged) fields.push('require2fa')
    const privacyChanged =
      privacy !== undefined &&
      JSON.stringify(privacy) !== JSON.stringify(storedPrivacySettings(organization.settings))
    if (privacyChanged) fields.push('privacy')
    const timezoneChanged =
      timezone !== undefined && timezone !== storedTimeZone(organization.settings)
    if (timezoneChanged) fields.push('timezone')
    const postFolders =
      input.postFolders !== undefined &&
      input.postFolders !== storedPostFolders(organization.settings)
        ? input.postFolders
        : undefined
    if (postFolders !== undefined) fields.push('postFolders')
    if (fields.length === 0) return

    await tx.organizations.update(organizationId, {
      ...(fields.includes('name') && name !== undefined ? { name } : {}),
      ...(policyChanged || privacyChanged || timezoneChanged || postFolders !== undefined
        ? {
            settings: {
              ...(policyChanged ? { require2fa } : {}),
              ...(privacyChanged ? { privacy } : {}),
              ...(timezoneChanged ? { timezone } : {}),
              ...(postFolders === undefined ? {} : { postFolders }),
            },
          }
        : {}),
    })
    await tx.audit.record({
      organizationId,
      actorId: actor.userId,
      ...auditOrigin(request),
      action: 'organization.settings_changed',
      entity: 'organization',
      entityId: organizationId,
      workspaceId: null,
      // which fields, never the name itself
      data: {
        fields,
        ...(policyChanged ? { require2fa: { from: current, to: require2fa } } : {}),
        ...(postFolders === undefined ? {} : { postFolders }),
      },
    })
  })
}
