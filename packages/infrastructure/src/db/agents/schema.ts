import { AGENT_CLIENT_NAME_MAX_LENGTH, AGENT_SCOPES } from '@app/domain'
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  inet,
  jsonb,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, tz, updatedAt } from '../columns.js'
import { users } from '../identity/schema.js'
import { organizations } from '../organizations/schema.js'
import { workspaces } from '../workspaces/schema.js'

// An agent connected to Feedway for a person in an agency (spec agenti e MCP §5.1 and §7, plan
// 10 Task M2): one row for each client, person and agency, written at the consent. The grant
// itself (consent and tokens) is in the authorization server's tables; this row is what the
// panel shows and revokes, and what the activity log names («Matteo, con Claude»). A revoked
// row stays, for the log; connecting again opens a new one.

export const agentConnections = pgTable(
  'agent_connections',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** the OAuth `client_id`: a URL for a client found by its metadata document (CIMD) */
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    /** where the client sends the person back («claude.ai»), as the consent showed it */
    clientHost: text('client_host').notNull(),
    scopes: text('scopes').array().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    lastUsedAt: tz('last_used_at'),
    lastIp: inet('last_ip'),
    revokedAt: tz('revoked_at'),
    revokedBy: uuid('revoked_by'),
    /** `panel`, `password_changed`, `signed_out_everywhere`, `security_lock`, `member_removed`… */
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    uniqueIndex('agent_connections_active_idx')
      .on(t.organizationId, t.userId, t.clientId)
      .where(sql`${t.revokedAt} is null`),
    index('agent_connections_user_idx').on(t.userId),
    check(
      'agent_connections_client_name',
      sql.raw(`char_length(client_name) between 1 and ${String(AGENT_CLIENT_NAME_MAX_LENGTH)}`),
    ),
    check(
      'agent_connections_scopes',
      sql.raw(
        `scopes <@ array[${AGENT_SCOPES.map((s) => `'${s}'`).join(', ')}]::text[] and 'read' = any(scopes)`,
      ),
    ),
    check(
      'agent_connections_revoked',
      sql`(${t.revokedAt} is null) = (${t.revokedReason} is null)`,
    ),
  ],
)

// The answers given to an agent's write calls (spec agenti e MCP §8.5, plan 10 Task M3): a call
// repeated with the same key answers the same, without doing it twice. A row is `running` while
// the call runs and `done` with its answer after; it expires (a day with the agent's key, two
// minutes without, five while running) and the retention removes it.

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /**
     * The agent's connection, or the personal token used on `/mcp` (plan 10 Task M9): no foreign
     * key, since it names one table or the other. An answer lasts a day at most and the
     * retention removes it; a connection or token ended stops its calls before any key is read.
     */
    connectionId: uuid('connection_id').notNull(),
    key: text('key').notNull(),
    tool: text('tool').notNull(),
    inputHash: text('input_hash').notNull(),
    status: text('status').notNull(),
    response: jsonb('response'),
    createdAt: createdAt(),
    expiresAt: tz('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.connectionId, t.key] }),
    index('idempotency_keys_expires_idx').on(t.expiresAt),
    check('idempotency_keys_key', sql`char_length(${t.key}) between 1 and 200`),
    check('idempotency_keys_status', sql`${t.status} in ('running', 'done')`),
    check('idempotency_keys_response', sql`(${t.status} = 'done') = (${t.response} is not null)`),
  ],
)

// The previews of an agent's actions in bulk (spec agenti e MCP §7 and §8.2, plan 10 Tasks M7
// and M8): `preview_*` keeps here the rows it checked and showed, and `confirm_*` takes only a
// preview of the same connection and person, not expired and not used, so the agent can never
// confirm rows other than those the person saw. A preview lives 30 minutes; the retention removes
// it.

export const agentPreviews = pgTable(
  'agent_previews',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /**
     * The agent's connection, or the personal token used on `/mcp` (plan 10 Task M9): no foreign
     * key, as for `idempotency_keys`. A preview lives 30 minutes and the retention removes it; a
     * connection or token ended stops its calls, so its previews are never confirmed.
     */
    connectionId: uuid('connection_id').notNull(),
    userId: uuid('user_id').notNull(),
    workspaceId: uuid('workspace_id').notNull(),
    /** `plan` (`preview_plan_import`), `bulk` (`preview_bulk_schedule`) */
    kind: text('kind').notNull(),
    /** the rows as checked, normalized: what the confirmation does */
    rows: jsonb('rows').notNull(),
    createdAt: createdAt(),
    expiresAt: tz('expires_at').notNull(),
    usedAt: tz('used_at'),
  },
  (t) => [
    index('agent_previews_expires_idx').on(t.expiresAt),
    foreignKey({
      name: 'agent_previews_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }).onDelete('cascade'),
    check('agent_previews_kind', sql`${t.kind} in ('plan', 'bulk')`),
    check('agent_previews_rows', sql`jsonb_typeof(${t.rows}) = 'array'`),
  ],
)
