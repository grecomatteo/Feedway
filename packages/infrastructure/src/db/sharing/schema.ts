import { SHARE_LABEL_MAX_LENGTH } from '@app/domain'
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { bytea, createdAt, tz, updatedAt } from '../columns.js'
import { organizations } from '../organizations/schema.js'
import { workspaces } from '../workspaces/schema.js'

// The client's links (spec §11.10, §13; plan 10 Task 4, P4 and P13). Only the token's SHA-256
// is stored, unique: the public host finds the link by it, the one read without a scope. The
// password is an argon2id hash; `password_version` goes up at every change, so the cookies of
// the old password stop opening the link (P3).

export const shareLinks = pgTable(
  'share_links',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    workspaceId: uuid('workspace_id').notNull(),
    tokenHash: bytea('token_hash').notNull(),
    label: text('label').notNull(),
    createdBy: uuid('created_by').notNull(),
    options: jsonb('options').notNull().default({}),
    passwordHash: text('password_hash'),
    passwordVersion: integer('password_version').notNull().default(1),
    expiresAt: tz('expires_at'),
    revokedAt: tz('revoked_at'),
    lastViewedAt: tz('last_viewed_at'),
    viewCount: integer('view_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('share_links_token_hash_idx').on(t.tokenHash),
    index('share_links_workspace_idx').on(t.organizationId, t.workspaceId),
    foreignKey({
      name: 'share_links_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }),
    check(
      'share_links_label',
      sql.raw(`char_length(label) between 1 and ${String(SHARE_LABEL_MAX_LENGTH)}`),
    ),
    check('share_links_token_hash', sql`octet_length(${t.tokenHash}) = 32`),
    check('share_links_password_version', sql`${t.passwordVersion} >= 1`),
    check('share_links_view_count', sql`${t.viewCount} >= 0`),
  ],
)
