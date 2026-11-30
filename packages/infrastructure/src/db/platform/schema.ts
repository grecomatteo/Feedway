import { AGENT_SCOPES, API_TOKEN_NAME_MAX_LENGTH } from '@app/domain'
import { sql } from 'drizzle-orm'
import { check, foreignKey, index, inet, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { bytea, createdAt, tz, updatedAt } from '../columns.js'
import { organizationMembers, organizations } from '../organizations/schema.js'

// Personal tokens (plan 10 Task M9, spec agenti e MCP §7 and §8.3): a person's token for scripts
// and automations in one agency, on the REST API and on `/mcp`. Only the SHA-256 of the token is
// kept. A revoked row stays, for the log, until the person leaves the agency.
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id').notNull(),
    name: text('name').notNull(),
    tokenHash: bytea('token_hash').notNull().unique(),
    scopes: text('scopes').array().notNull(),
    expiresAt: tz('expires_at'),
    revokedAt: tz('revoked_at'),
    revokedBy: uuid('revoked_by'),
    /** `panel`, `password_changed`, `signed_out_everywhere`, `security_lock`… as the agents' */
    revokedReason: text('revoked_reason'),
    lastUsedAt: tz('last_used_at'),
    lastIp: inet('last_ip'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('api_tokens_organization_id_idx').on(t.organizationId),
    index('api_tokens_user_idx').on(t.userId),
    check(
      'api_tokens_name',
      sql.raw(`char_length(name) between 1 and ${String(API_TOKEN_NAME_MAX_LENGTH)}`),
    ),
    check(
      'api_tokens_scopes',
      sql.raw(
        `scopes <@ array[${AGENT_SCOPES.map((s) => `'${s}'`).join(', ')}]::text[] and 'read' = any(scopes)`,
      ),
    ),
    check('api_tokens_revoked', sql`(${t.revokedAt} is null) = (${t.revokedReason} is null)`),
    foreignKey({
      name: 'api_tokens_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('cascade'),
  ],
)

// Our request limits and failure counters (RateLimiter). Not Better Auth's rate_limits: the
// library prunes that table by age on its own, which would reset our account lockout.
// No agency data, so no RLS.
export const rateLimitCounters = pgTable('rate_limit_counters', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  // hits: start of the current fixed window; failures: time of the first one
  startedAt: tz('started_at').notNull(),
  updatedAt: tz('updated_at').notNull(),
})
