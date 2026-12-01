import { MAINTENANCE_RUN_STATUSES } from '@app/application'
import { check, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { inList, tz } from '../columns.js'

/**
 * One run of the night's general clean-up (plan 11 Task 3, P5): the platform's own rows, no
 * agency. Written by the worker and read by Piattaforma → Stato, both in the system scope (the
 * repository checks it, like `system_heartbeats`).
 */
export const maintenanceRuns = pgTable(
  'maintenance_runs',
  {
    id: uuid('id').primaryKey(),
    startedAt: tz('started_at').notNull(),
    finishedAt: tz('finished_at'),
    status: text('status').notNull().default('running'),
    // { <entry>: { rows, bytes? } }: counts only
    removed: jsonb('removed').notNull().default({}),
    errorText: text('error_text'),
  },
  (t) => [
    index('maintenance_runs_started_idx').on(t.startedAt.desc()),
    check('maintenance_runs_status', inList('status', MAINTENANCE_RUN_STATUSES)),
  ],
)
