import { isPlainDisplayName } from '../identity/display-name.js'
import {
  AGENT_SCOPES,
  checkConsentScopes,
  type AgentScope,
  type ConsentScopesRefusal,
} from './agents.js'

// Personal tokens (plan 10 Task M9, spec agenti e MCP §8.3): scripts and automations (n8n, Make,
// `claude -p`) act for a person in one agency, with the same scopes and rules as an agent that
// connected with OAuth. The token is shown once; only its hash is stored.

/** Every token starts with it: a leaked one is easy to recognize, and to tell from OAuth's. */
export const API_TOKEN_PREFIX = 'fwp_'

/** 32 random bytes in base64url after the prefix. */
const API_TOKEN_FORMAT = /^fwp_[A-Za-z0-9_-]{43}$/

export const API_TOKEN_NAME_MAX_LENGTH = 60

/** Tokens in use a person may hold in an agency: more is a sign something is wrong. */
export const API_TOKENS_PER_PERSON_MAX = 20

/** The expiries offered, in days; `null` is «nessuna scadenza». */
export const API_TOKEN_EXPIRY_DAYS = [7, 30, 90, 365] as const
export type ApiTokenExpiryDays = (typeof API_TOKEN_EXPIRY_DAYS)[number]

/** Whether a bearer token is meant as a personal token (and not as an OAuth access token). */
export const looksLikeApiToken = (token: string): boolean => token.startsWith(API_TOKEN_PREFIX)

/** Whether a token has the form we issue: anything else is refused without a lookup. */
export const isApiTokenFormat = (token: string): boolean => API_TOKEN_FORMAT.test(token)

export interface ApiTokenInput {
  name: string
  scopes: AgentScope[]
  expiresInDays: ApiTokenExpiryDays | null
}

export type ApiTokenInputRefusal =
  | { ok: false; field: 'name' | 'expiresInDays' }
  | { ok: false; field: 'scopes'; reason: ConsentScopesRefusal }

/**
 * A new token as the person asked for it: a plain name, reading among the scopes and nothing
 * above the agency's ceiling (as at an agent's consent), one of the expiries offered.
 */
export function checkApiTokenInput(
  raw: { name: string; scopes: readonly string[]; expiresInDays: number | null },
  max: AgentScope,
): { ok: true; value: ApiTokenInput } | ApiTokenInputRefusal {
  const name = raw.name.trim()
  if (
    name === '' ||
    Array.from(name).length > API_TOKEN_NAME_MAX_LENGTH ||
    !isPlainDisplayName(name)
  )
    return { ok: false, field: 'name' }
  const scopes = checkConsentScopes(raw.scopes, AGENT_SCOPES, max)
  if (!scopes.ok) return { ok: false, field: 'scopes', reason: scopes.reason }
  const days = raw.expiresInDays
  if (days !== null && !(API_TOKEN_EXPIRY_DAYS as readonly number[]).includes(days))
    return { ok: false, field: 'expiresInDays' }
  return {
    ok: true,
    value: { name, scopes: scopes.scopes, expiresInDays: days as ApiTokenExpiryDays | null },
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** When a token made now stops working; null: never by itself (it can still be revoked). */
export function apiTokenExpiry(now: Date, days: ApiTokenExpiryDays | null): Date | null {
  return days === null ? null : new Date(now.getTime() + days * DAY_MS)
}
