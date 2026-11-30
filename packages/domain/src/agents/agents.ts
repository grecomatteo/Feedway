import { isPlainDisplayName } from '../identity/display-name.js'

/**
 * What an agent may do for a person (spec agenti e MCP §8.3). Each level comes with the ones
 * below it in the agency's ceiling; at the consent the person ticks any of them, reading always.
 */
export const AGENT_SCOPES = ['read', 'drafts', 'schedule', 'publish'] as const
export type AgentScope = (typeof AGENT_SCOPES)[number]

/** The scopes the authorization server knows: the agents' plus the refresh token's. */
export const OAUTH_SCOPES = ['offline_access', ...AGENT_SCOPES] as const

/** «Pubblicare subito» is off until the Owner allows it (spec §8.3). */
export const DEFAULT_AGENT_MAX_SCOPE: AgentScope = 'schedule'

/** Ticked at the consent unless the person unticks them; publishing never (D-132 point 5). */
export const DEFAULT_CONSENT_SCOPES: readonly AgentScope[] = ['read', 'drafts', 'schedule']

/** Posts that agents may schedule in a day for an agency (D-132 point 7). */
export const AGENT_DAILY_POST_LIMIT_DEFAULT = 100
export const AGENT_DAILY_POST_LIMIT_MAX = 1000

export const isAgentScope = (value: unknown): value is AgentScope =>
  typeof value === 'string' && (AGENT_SCOPES as readonly string[]).includes(value)

/** The scopes allowed under a ceiling, in order. */
export function scopesUpTo(max: AgentScope): AgentScope[] {
  return AGENT_SCOPES.slice(0, AGENT_SCOPES.indexOf(max) + 1)
}

/**
 * What a call of an agent may do: the scopes of its token, still granted by its connection (a
 * new consent can take some away) and within the agency's ceiling (the Owner can lower it).
 */
export function effectiveAgentScopes(
  token: readonly string[],
  connection: readonly AgentScope[],
  max: AgentScope,
): AgentScope[] {
  const allowed = scopesUpTo(max)
  return AGENT_SCOPES.filter(
    (s) => token.includes(s) && connection.includes(s) && allowed.includes(s),
  )
}

/**
 * Calls a connection may make (spec agenti e MCP §8.4): reads 120 a minute, anything that
 * changes something 30 a minute. Files and the bulk previews add their own (tasks M5, M8).
 */
export function agentCallLimit(scope: AgentScope): { limit: number; windowMs: number } {
  return { limit: scope === 'read' ? 120 : 30, windowMs: 60_000 }
}

export type ConsentScopesRefusal = 'READ_REQUIRED' | 'NOT_REQUESTED' | 'ABOVE_MAX' | 'UNKNOWN'

/**
 * The scopes a person grants: ones the client asked for, within the agency's ceiling, reading
 * among them (an agent that cannot read cannot tell what it is doing).
 */
export function checkConsentScopes(
  chosen: readonly string[],
  requested: readonly string[],
  max: AgentScope,
): { ok: true; scopes: AgentScope[] } | { ok: false; reason: ConsentScopesRefusal } {
  if (!chosen.every(isAgentScope)) return { ok: false, reason: 'UNKNOWN' }
  if (!chosen.includes('read')) return { ok: false, reason: 'READ_REQUIRED' }
  if (!chosen.every((s) => requested.includes(s))) return { ok: false, reason: 'NOT_REQUESTED' }
  const allowed = scopesUpTo(max)
  if (!chosen.every((s) => allowed.includes(s))) return { ok: false, reason: 'ABOVE_MAX' }
  return { ok: true, scopes: AGENT_SCOPES.filter((s) => chosen.includes(s)) }
}

/**
 * What the Owner chooses for the agency's agents (Impostazioni → Agenti collegati). On until the
 * Owner turns them off: every agent still needs a person's consent.
 */
export interface AgentSettings {
  enabled: boolean
  maxScope: AgentScope
  dailyPostLimit: number
}

const isDailyPostLimit = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= AGENT_DAILY_POST_LIMIT_MAX

/** What an agency stored under `settings.agents`, field by field; the defaults otherwise. */
export function storedAgentSettings(settings: Record<string, unknown>): AgentSettings {
  const raw = settings.agents
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  return {
    enabled: stored.enabled !== false,
    maxScope: isAgentScope(stored.maxScope) ? stored.maxScope : DEFAULT_AGENT_MAX_SCOPE,
    dailyPostLimit: isDailyPostLimit(stored.dailyPostLimit)
      ? stored.dailyPostLimit
      : AGENT_DAILY_POST_LIMIT_DEFAULT,
  }
}

export function checkAgentSettings(raw: {
  enabled: unknown
  maxScope: unknown
  dailyPostLimit: unknown
}):
  | { ok: true; value: AgentSettings }
  | { ok: false; field: 'enabled' | 'maxScope' | 'dailyPostLimit' } {
  if (typeof raw.enabled !== 'boolean') return { ok: false, field: 'enabled' }
  if (!isAgentScope(raw.maxScope)) return { ok: false, field: 'maxScope' }
  if (!isDailyPostLimit(raw.dailyPostLimit)) return { ok: false, field: 'dailyPostLimit' }
  return {
    ok: true,
    value: { enabled: raw.enabled, maxScope: raw.maxScope, dailyPostLimit: raw.dailyPostLimit },
  }
}

/** The chats whose servers may register a client (spec §8.7, D-132 point 2). */
export const KNOWN_AGENT_REDIRECT_HOSTS: readonly string[] = ['claude.ai', 'chatgpt.com']
const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

/**
 * A `redirect_uri` that dynamic registration accepts: https on a chat we know, or http on this
 * computer's loopback (Claude Code and other programs on the person's machine).
 */
export function isKnownAgentRedirectUri(uri: string): boolean {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return false
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '') return false
  if (url.protocol === 'https:') return KNOWN_AGENT_REDIRECT_HOSTS.includes(url.hostname)
  return url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname)
}

/** The host a client sends the person back to: the consent shows it («claude.ai»). */
export function redirectHost(uri: string): string {
  try {
    return new URL(uri).hostname
  } catch {
    return ''
  }
}

export const AGENT_CLIENT_NAME_MAX_LENGTH = 60

/**
 * The name of a client as the panel shows it: the one it declared, if plain text, cut to 60
 * characters; otherwise the domain it goes back to, which it cannot fake.
 */
export function agentClientName(declared: string | null | undefined, redirectUri: string): string {
  const name = (declared ?? '').trim()
  if (name !== '' && isPlainDisplayName(name))
    return Array.from(name).slice(0, AGENT_CLIENT_NAME_MAX_LENGTH).join('')
  return redirectHost(redirectUri)
}
