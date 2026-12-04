import {
  avatarUrl,
  logoUrl,
  displayName,
  requiresSecondFactor,
  sessionSatisfiesSecondFactor,
  isModuleEnabled,
  storedTimeZone,
  type OrgRole,
  type Palette,
} from '@app/domain'
import type { AuthSessionInfo } from '../ports/auth.js'
import type { IdentityDeps } from './identity-deps.js'

export interface SessionUser {
  id: string
  email: string
  name: string
  nickname: string | null
  displayName: string
  platformRole: 'admin' | null
  avatarUrl: string | null
  theme: 'light' | 'dark' | 'system'
  palette: Palette
  locale: string
  timezone: string | null
  lastOrganizationSlug: string | null
  /** Active memberships only; a suspended agency is listed with its status. */
  organizations: {
    id: string
    slug: string
    name: string
    role: OrgRole
    status: 'active' | 'suspended'
    /** The 256 px logo in the panel; null: the initials. */
    logoUrl: string | null
    /** IANA, the agency's zone: days and times of its posts (D-58), for every role (D-78) */
    timezone: string
    /** The modules the agency uses (plan 09 P2) */
    modules: { plan: boolean; insights: boolean }
  }[]
  secondFactor: { required: boolean; totpEnabled: boolean; passkeys: number }
  /** False for an activation whose passkey never came, or an account with passkeys only. */
  hasPassword: boolean
}

export type SessionState = 'active' | 'second_factor_required'

export interface ResolvedSession {
  user: SessionUser
  session: AuthSessionInfo
  state: SessionState
  /** The renewed session cookie, to forward with the answer (see `Auth.getSession`). */
  setCookie: string[]
}

/** What `resolveSessionUser` needs: also built for the Better Auth hooks, which have no `Auth`. */
export type SessionUserDeps = Pick<IdentityDeps, 'uow'> & {
  config: Pick<IdentityDeps['config'], 'require2fa'>
}

/**
 * The person behind a request. Null without a valid session; a disabled or anonymized person
 * is signed out everywhere on the spot.
 */
export async function resolveSession(
  deps: Pick<IdentityDeps, 'uow' | 'auth' | 'config'>,
  input: { headers: Headers },
): Promise<ResolvedSession | null> {
  // the adapter drops sessions past 12 h idle or 30 days from creation
  const found = await deps.auth.getSession(input.headers)
  if (!found) return null
  const resolved = await resolveSessionUser(deps, found.session)
  if (!resolved) {
    await deps.auth.revokeAllSessions(found.userId)
    return null
  }
  return { session: found.session, setCookie: found.setCookie, ...resolved }
}

/**
 * The person of a session already known to be valid, and whether that session still owes the
 * second factor. Null for a disabled or anonymized person: the caller closes the sessions.
 */
export async function resolveSessionUser(
  deps: SessionUserDeps,
  session: AuthSessionInfo,
): Promise<{ user: SessionUser; state: SessionState } | null> {
  const { userId } = session
  const loaded = await deps.uow.run({ userId }, async (tx) => {
    const user = await tx.users.findById(userId)
    if (!user || user.status !== 'active' || user.anonymizedAt !== null) return null
    const memberships = (await tx.orgMembers.listForUser(userId)).filter(
      (m) => m.status === 'active',
    )
    return { user, memberships, ...(await tx.users.signInFactors(userId)) }
  })
  if (!loaded) return null
  const { user, memberships, passkeys, hasPassword } = loaded

  const required = requiresSecondFactor({
    platformRole: user.platformRole,
    platformPolicy: deps.config.require2fa,
    orgRoles: memberships.map((m) => ({ role: m.role, policy: m.require2fa ?? 'admins' })),
  })
  // a suspended agency would only answer 403: the panel picks another one
  const last = memberships.find(
    (m) => m.organizationId === user.lastOrganizationId && m.organizationStatus === 'active',
  )
  return {
    state:
      required && !sessionSatisfiesSecondFactor(session.authMethod)
        ? 'second_factor_required'
        : 'active',
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      nickname: user.nickname,
      displayName: displayName(user),
      platformRole: user.platformRole,
      avatarUrl: avatarUrl(user.id, user.avatarKey),
      theme: user.theme,
      palette: user.palette,
      locale: user.locale,
      timezone: user.timezone,
      lastOrganizationSlug: last?.slug ?? null,
      organizations: memberships.map((m) => ({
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
      })),
      secondFactor: { required, totpEnabled: user.twoFactorEnabled, passkeys },
      hasPassword,
    },
  }
}
