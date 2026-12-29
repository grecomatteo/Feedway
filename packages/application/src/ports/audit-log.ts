import type { AgentOrigin } from '../request-context.js'

export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.second_factor_failed',
  'auth.logout',
  'auth.password_changed',
  'auth.password_reset',
  'auth.email_change_requested',
  'auth.email_changed',
  'auth.totp_enabled',
  'auth.totp_disabled',
  'auth.backup_codes_regenerated',
  'auth.passkey_added',
  'auth.passkey_removed',
  'auth.reauthenticated',
  'auth.new_device',
  'auth.security_lock',
  'auth.security_lock_notified',
  'auth.recovery_link_sent',
  'session.revoked',
  'user.invited',
  'user.invite_resent',
  'user.invite_revoked',
  'user.activated',
  'user.disabled',
  'user.identity_verified',
  'user.enabled',
  'user.access_reset',
  'user.role_changed',
  'user.password_reset_link',
  'user.profile_updated',
  'user.avatar_changed',
  'user.data_exported',
  'user.anonymized',
  'user.anonymization_scheduled',
  'user.anonymization_skipped',
  'organization.created',
  'organization.suspended',
  'organization.reactivated',
  'organization.limits_changed',
  'organization.settings_changed',
  'organization.logo_changed',
  'organization.branding_changed',
  'organization.ownership_transferred',
  'workspace.created',
  'workspace.renamed',
  'workspace.archived',
  'workspace.settings_changed',
  'member.added',
  'member.role_changed',
  'member.removed',
  'platform.mail_settings_changed',
  'platform.mail_test_sent',
  'platform.telegram_bot_changed',
  'platform.telegram_bot_removed',
  'platform.external_watch_changed',
  'platform.external_watch_removed',
  'platform.backup_requested',
  'platform.encryption_key_rotated',
  'integration.meta_changed',
  'integration.meta_tested',
  'integration.telegram_changed',
  'integration.telegram_removed',
  'connection.created',
  'connection.token_replaced',
  'accounts.imported',
  'account.assigned',
  'account.unassigned',
  'media.deleted',
  'media.retried',
  'post.created',
  'post.updated',
  'post.scheduled',
  'post.unscheduled',
  'post.cancelled',
  'post.deleted',
  // «Eliminati» (plan 09 Scelta 12): by a person, or by the night's clean-up (`reason: 'retention'`)
  'post.trashed',
  'post.restored',
  'post.retried',
  // «Pubblica di nuovo» on a post taken off the platform
  'post.republished',
  'post.verified_manually',
  'post.target_cancelled',
  'post.resumed',
  'post.published_now',
  // the worker: a destination ended not out, whatever the reason (D-120.8)
  'post.target_failed',
  // the worker: it was out, and somebody (or Meta) took it off
  'post.target_removed',
  // the client's links (plan 10 Task 4): never the token, nor the password
  'share_link.created',
  'share_link.updated',
  'share_link.password_changed',
  'share_link.revoked',
  // the statistics in the client's links (plan 12b, scelta 2): what they show
  'insights.link_changed',
  // agents (plan 10 Task M2): a consent given or renewed, a connection ended, the Owner's rules
  'agent.connected',
  'agent.revoked',
  'organization.agents_changed',
  // personal tokens (plan 10 Task M9): never the token, only its name and scopes
  'api_token.created',
  'api_token.revoked',
] as const

export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export const AUDIT_SOURCES = ['panel', 'api', 'mcp', 'system'] as const

export type AuditSource = (typeof AUDIT_SOURCES)[number]

export interface AuditEntry {
  /** null: a personal entry of the actor, or a platform entry. */
  organizationId: string | null
  actorId: string | null
  source: AuditSource
  action: AuditAction
  entity: string
  entityId: string | null
  workspaceId: string | null
  ip: string | null
  data?: Record<string, unknown>
  /** An agent's action: written into `data` as `{ via, connectionId }` («Matteo, con Claude»). */
  agent?: AgentOrigin
}

/** About the person, not an agency: always recorded with `organizationId: null`. */
export function isPersonalAuditAction(action: AuditAction): boolean {
  return (
    action.startsWith('auth.') ||
    action === 'user.profile_updated' ||
    action === 'user.avatar_changed' ||
    action === 'user.data_exported'
  )
}

/** An agency's entry as stored; `position` is `createdAt` to the microsecond, in UTC. */
export interface AuditRecord {
  id: string
  organizationId: string
  actorId: string | null
  source: AuditSource
  action: AuditAction
  entity: string | null
  entityId: string | null
  workspaceId: string | null
  data: Record<string, unknown>
  createdAt: Date
  /** `YYYY-MM-DDTHH:MM:SS.ffffffZ`: a JavaScript date would round the microseconds away. */
  position: string
}

export interface AuditQuery {
  organizationId: string
  workspaceId?: string
  actorId?: string
  action?: AuditAction
  source?: AuditSource
  /** The entries of one thing (a post), with `entity`. */
  entity?: string
  entityId?: string
  /** Inclusive. */
  from?: Date
  /** Exclusive. */
  to?: Date
  /** Entries strictly older than this one, in (created_at, id) order. */
  after?: { position: string; id: string }
  limit: number
}

/** One of the person's own entries, for "Scarica i miei dati": the IP included. */
export interface OwnAuditRecord {
  id: string
  /** null: a personal or platform entry. */
  organizationId: string | null
  actorId: string
  source: AuditSource
  action: AuditAction
  entity: string | null
  entityId: string | null
  workspaceId: string | null
  ip: string | null
  data: Record<string, unknown>
  createdAt: Date
  position: string
}

/** Append-only; an entry is written in the same transaction as the change it describes. */
export interface AuditLog {
  record(entry: AuditEntry): Promise<void>
  /** Entries of one agency only (never those without one), newest first, ties broken by id. */
  listForOrganization(query: AuditQuery): Promise<AuditRecord[]>
  /**
   * What `actorId` did: in one agency, or (`organizationId: null`) the entries with no agency,
   * readable only in the person's own scope. Newest first, as `listForOrganization`.
   */
  listOwn(query: {
    organizationId: string | null
    actorId: string
    after?: { position: string; id: string }
    limit: number
  }): Promise<OwnAuditRecord[]>
  /**
   * Whether an entry like this is already recorded (to record it once when a step is repeated).
   * `organizationId: null` looks only at entries with no agency, which row level security shows
   * to their author or in the system scope.
   */
  exists(query: {
    organizationId: string | null
    action: AuditAction
    entityId: string
    /** Any source when left out. */
    source?: AuditSource
  }): Promise<boolean>
  /** The newest entry like this, with its time and data; same visibility as `exists`. */
  latest(query: {
    organizationId: string | null
    action: AuditAction
    entityId: string
  }): Promise<{ createdAt: Date; data: Record<string, unknown> } | null>
  /** Shortens the IPs of entries older than `before` (§15.7); returns how many. */
  shortenIpsBefore(before: Date): Promise<number>
  /**
   * How many entries of these actions agents wrote in the agency in `[from, to)` (`source:
   * 'mcp'`, or 'api' of a personal token): the posts scheduled by agents in a day, for the Owner's limit (plan 10 Task M6).
   */
  countByAgents(query: {
    organizationId: string
    actions: readonly AuditAction[]
    from: Date
    to: Date
  }): Promise<number>
  /**
   * The night's clean-up (plan 11 Task 3, Matteo 1/12): removes the entries older than a month
   * (`MAINTENANCE_KEEP.auditMs`), except `AUDIT_ACTIONS_KEPT` for 25 months, `limit` at most.
   * The times are the database's own (`audit_purge`), so no caller can ask for more. In an
   * agency's scope its entries; in the system scope with `platformOnly` the entries of no agency
   * (the platform's and the personal ones). The log is append-only: this is its only delete.
   */
  purgeOld(q: { platformOnly: boolean; limit: number }): Promise<number>
}
