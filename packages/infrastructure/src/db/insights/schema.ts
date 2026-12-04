import {
  INSIGHTS_MEDIA_KINDS,
  INSIGHTS_PERIODS,
  INSIGHTS_REPORT_NOTE_MAX_LENGTH,
} from '@app/domain'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { socialAccounts } from '../accounts/schema.js'
import { createdAt, inList, tz, updatedAt } from '../columns.js'
import { organizations } from '../organizations/schema.js'
import { workspaces } from '../workspaces/schema.js'

// The statistics (plan 12b, Task S2, D-150): numbers of the accounts and their posts as Meta
// gives them, kept as long as the account (Matteo, 4/12: «conserviamo tutto»). Per account, not
// per client: an account may be in more clients, and the reads start from the client's accounts.
// The metrics are `jsonb` with Meta's names, because Meta renames them; the domain translates.
// `post_stats.post_target_id` points to the post of Feedway with `ON DELETE SET NULL`, written by
// hand in the migration, like `plan_items.post_id`.

const accountFk = (
  name: string,
  t: { organizationId: AnyPgColumn; socialAccountId: AnyPgColumn },
) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.socialAccountId],
    foreignColumns: [socialAccounts.organizationId, socialAccounts.id],
  }).onDelete('cascade')

/** One day of an account: Meta's numbers of that day, and the followers last read on it. */
export const accountStatsDaily = pgTable(
  'account_stats_daily',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    socialAccountId: uuid('social_account_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    followers: integer('followers'),
    metrics: jsonb('metrics').notNull().default({}),
    fetchedAt: tz('fetched_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.socialAccountId, t.day] }),
    accountFk('account_stats_daily_account_fk', t),
    check('account_stats_daily_followers', sql`${t.followers} is null or ${t.followers} >= 0`),
  ],
)

/** Every reading of the followers (4 a day): Meta keeps no history of them. */
export const accountFollowers = pgTable(
  'account_followers',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    socialAccountId: uuid('social_account_id').notNull(),
    readAt: tz('read_at').notNull(),
    followers: integer('followers').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.socialAccountId, t.readAt] }),
    accountFk('account_followers_account_fk', t),
    check('account_followers_followers', sql`${t.followers} >= 0`),
  ],
)

/** Meta's totals of a period: reach and the people reached are never a sum of days. */
export const accountStatsPeriod = pgTable(
  'account_stats_period',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    socialAccountId: uuid('social_account_id').notNull(),
    period: text('period').notNull(),
    fromDay: date('from_day', { mode: 'string' }).notNull(),
    toDay: date('to_day', { mode: 'string' }).notNull(),
    metrics: jsonb('metrics').notNull().default({}),
    fetchedAt: tz('fetched_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.socialAccountId, t.period, t.fromDay, t.toDay] }),
    accountFk('account_stats_period_account_fk', t),
    check('account_stats_period_period', inList('period', INSIGHTS_PERIODS)),
    check('account_stats_period_days', sql`${t.fromDay} <= ${t.toDay}`),
  ],
)

/** A published post or story of an account, of Feedway or not, with its latest numbers. */
export const postStats = pgTable(
  'post_stats',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    socialAccountId: uuid('social_account_id').notNull(),
    externalMediaId: text('external_media_id').notNull(),
    postTargetId: uuid('post_target_id'),
    mediaType: text('media_type').notNull(),
    publishedAt: tz('published_at'),
    permalink: text('permalink'),
    thumbnailKey: text('thumbnail_key'),
    metrics: jsonb('metrics').notNull().default({}),
    fetchedAt: tz('fetched_at'),
    nextFetchAt: tz('next_fetch_at'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('post_stats_media').on(t.organizationId, t.socialAccountId, t.externalMediaId),
    accountFk('post_stats_account_fk', t),
    // the scan every 15 minutes, across the agencies
    index('post_stats_due_idx')
      .on(t.nextFetchAt)
      .where(sql`${t.nextFetchAt} is not null`),
    index('post_stats_account_published_idx').on(
      t.organizationId,
      t.socialAccountId,
      t.publishedAt,
    ),
    check('post_stats_media_type', inList('media_type', INSIGHTS_MEDIA_KINDS)),
    check('post_stats_external_id', sql`char_length(${t.externalMediaId}) between 1 and 64`),
  ],
)

/** How far each account's collection has gone: the history, the last round, «Aggiorna ora». */
export const insightsAccountState = pgTable(
  'insights_account_state',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    socialAccountId: uuid('social_account_id').notNull(),
    lastRoundAt: tz('last_round_at'),
    /** `ok`, `permission_missing`, `rejected`, `unavailable`, `rate_limited`, `waiting` */
    lastStatus: text('last_status'),
    /** the oldest day of the daily history read; null: not started */
    historyBefore: date('history_before', { mode: 'string' }),
    historyDone: boolean('history_done').notNull().default(false),
    /** where the list of the old posts goes on; null with `mediaDone`: all read */
    mediaCursor: text('media_cursor'),
    mediaDone: boolean('media_done').notNull().default(false),
    /** the history's calls of `historyDay` (its cap per day) */
    historyDay: date('history_day', { mode: 'string' }),
    historyCalls: integer('history_calls').notNull().default(0),
    refreshedAt: tz('refreshed_at'),
    /** Until when the account's posts were listed whole: the next round lists from here. */
    listedUntil: tz('listed_until'),
    /** The last day the rounds read (agency's): days missed since are read by the next one. */
    daysUntil: date('days_until', { mode: 'string' }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.socialAccountId] }),
    accountFk('insights_account_state_account_fk', t),
    check('insights_account_state_calls', sql`${t.historyCalls} >= 0`),
  ],
)

/**
 * A client's report and link choices (scelte 1, 2, 5): the accounts and sections of the last
 * report, the agency's note (only in the report, never in the link), and what the link shows.
 */
export const insightsReportSettings = pgTable(
  'insights_report_settings',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    workspaceId: uuid('workspace_id').notNull(),
    reportAccounts: jsonb('report_accounts'),
    reportSections: jsonb('report_sections'),
    note: text('note').notNull().default(''),
    shareInLink: boolean('share_in_link').notNull().default(false),
    linkAccounts: jsonb('link_accounts'),
    linkSections: jsonb('link_sections'),
    updatedBy: uuid('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.workspaceId] }),
    foreignKey({
      name: 'insights_report_settings_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }).onDelete('cascade'),
    check(
      'insights_report_settings_note',
      sql.raw(`char_length(note) <= ${String(INSIGHTS_REPORT_NOTE_MAX_LENGTH)}`),
    ),
  ],
)
