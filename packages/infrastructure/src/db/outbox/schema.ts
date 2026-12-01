import { OUTBOX_EVENT_TYPES } from '@app/domain'
import { index, jsonb, pgTable, text, uuid, check, uniqueIndex } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { createdAt, inList, tz, updatedAt } from '../columns.js'
import { organizations } from '../organizations/schema.js'

/**
 * What happened, written in the transaction of the change and sent later (§12.2, §13): the
 * notifications of stage 8 read it. `organization_id` null: an event of the platform, seen only
 * in the system scope.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id),
    type: text('type').notNull(),
    // ids and codes only (`OutboxPayload`)
    payload: jsonb('payload').notNull().default({}),
    dispatchedAt: tz('dispatched_at'),
    // an event that must be written once only, whatever runs again (`meta.reminder`,
    // `account.unhealthy`, plan 08 Task 4)
    dedupeKey: text('dedupe_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // what is still to send, oldest first
    index('outbox_events_pending_idx')
      .on(t.createdAt)
      .where(sql`${t.dispatchedAt} is null`),
    index('outbox_events_organization_idx').on(t.organizationId, t.createdAt),
    // per agency: a key of one agency never hides another's event. NULLS NOT DISTINCT, so a
    // key holds for the platform's events too (no agency): written by hand in migration 0044,
    // drizzle has no word for it on an index
    uniqueIndex('outbox_events_dedupe_idx')
      .on(t.organizationId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    check('outbox_events_type', inList('type', OUTBOX_EVENT_TYPES)),
  ],
)
