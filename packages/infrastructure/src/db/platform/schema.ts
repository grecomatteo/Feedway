import {
  AGENT_SCOPES,
  API_TOKEN_NAME_MAX_LENGTH,
  BACKUP_ERROR_CODES,
  BACKUP_ERROR_TEXT_MAX,
  BACKUP_KINDS,
  BACKUP_RUN_STATUSES,
} from '@app/domain'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  inet,
  integer,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { bytea, createdAt, inList, tz, updatedAt } from '../columns.js'
import { users } from '../identity/schema.js'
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

// The nightly backup (plan 11 P1–P3, ADR 028). Tables of the platform, with no agency data: the
// backup service writes them as `postgres`; the runtime role reads them (Piattaforma → Stato,
// the web's watch) and only adds rows to `backup_requests` (migrate.ts takes the rest away).
export const backupRuns = pgTable(
  'backup_runs',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    startedAt: tz('started_at').notNull(),
    finishedAt: tz('finished_at'),
    status: text('status').notNull(),
    dumpBytes: bigint('dump_bytes', { mode: 'number' }),
    libraryBytes: bigint('library_bytes', { mode: 'number' }),
    libraryFiles: integer('library_files'),
    /** the copy was restored as a test and matched; null: the test was skipped (no space) */
    verified: boolean('verified'),
    errorCode: text('error_code'),
    errorText: text('error_text'),
    /** the disk of BACKUP_DIR when the run ended */
    freeBytes: bigint('free_bytes', { mode: 'number' }),
    totalBytes: bigint('total_bytes', { mode: 'number' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('backup_runs_started_idx').on(t.startedAt),
    check('backup_runs_kind', inList('kind', BACKUP_KINDS)),
    check('backup_runs_status', inList('status', BACKUP_RUN_STATUSES)),
    check('backup_runs_error_code', inList('error_code', BACKUP_ERROR_CODES)),
    check(
      'backup_runs_error_text',
      sql.raw(`char_length(error_text) <= ${String(BACKUP_ERROR_TEXT_MAX)}`),
    ),
    check('backup_runs_finished', sql`(${t.status} = 'running') = (${t.finishedAt} is null)`),
  ],
)

/**
 * When the backup came to this installation: the migration writes its one row. The alarm of
 * the missing backup counts 26 hours from here when no run went well yet, also when the
 * service never starts (plan 11 Task 1).
 */
export const backupInstallation = pgTable(
  'backup_installation',
  {
    id: smallint('id').primaryKey().default(1),
    installedAt: tz('installed_at').notNull().defaultNow(),
  },
  (t) => [check('backup_installation_one_row', sql`${t.id} = 1`)],
)

/** «Fai un backup adesso»: the service takes every request still open with its next run. */
export const backupRequests = pgTable(
  'backup_requests',
  {
    id: uuid('id').primaryKey(),
    requestedBy: uuid('requested_by').references(() => users.id),
    requestedAt: tz('requested_at').notNull(),
    takenAt: tz('taken_at'),
  },
  (t) => [
    index('backup_requests_open_idx')
      .on(t.requestedAt)
      .where(sql`${t.takenAt} is null`),
    // «Fai un backup adesso» (plan 11 Task 5): one open request at a time, also for two clicks
    // in the same instant; the backup service takes them all at once anyway
    uniqueIndex('backup_requests_one_open_idx')
      .on(sql`(true)`)
      .where(sql`${t.takenAt} is null`),
  ],
)

/** The monthly test with the private key (`scripts/restore-check.sh`, plan 11 P3). */
export const restoreChecks = pgTable(
  'restore_checks',
  {
    id: uuid('id').primaryKey(),
    checkedAt: tz('checked_at').notNull(),
    status: text('status').notNull(),
    dumpName: text('dump_name').notNull(),
    tablesChecked: integer('tables_checked').notNull().default(0),
    errorText: text('error_text'),
  },
  (t) => [
    index('restore_checks_checked_idx').on(t.checkedAt),
    check('restore_checks_status', inList('status', ['ok', 'failed'])),
    check(
      'restore_checks_error_text',
      sql.raw(`char_length(error_text) <= ${String(BACKUP_ERROR_TEXT_MAX)}`),
    ),
  ],
)
