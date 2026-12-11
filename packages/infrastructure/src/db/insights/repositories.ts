import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm'
import type {
  InsightsAccountState,
  InsightsReportSettingsRecord,
  InsightsRepository,
  MetricValues,
  PostStatsRecord,
} from '@app/application'
import type { InsightsMediaKindName } from '@app/domain'
import type { DbExecutor } from '../client.js'
import {
  accountFollowers,
  accountStatsDaily,
  accountStatsPeriod,
  insightsAccountState,
  insightsReportSettings,
  postStats,
} from './schema.js'

// The statistics Feedway keeps (plan 12b, Task S2): every query filters by the agency in SQL
// too; row level security is the second barrier.

const EMPTY_STATE: InsightsAccountState = {
  lastRoundAt: null,
  lastStatus: null,
  historyBefore: null,
  historyDone: false,
  mediaCursor: null,
  mediaDone: false,
  historyDay: null,
  historyCalls: 0,
  refreshedAt: null,
  listedUntil: null,
  daysUntil: null,
}

const postColumns = {
  id: postStats.id,
  organizationId: postStats.organizationId,
  socialAccountId: postStats.socialAccountId,
  externalMediaId: postStats.externalMediaId,
  postTargetId: postStats.postTargetId,
  mediaType: postStats.mediaType,
  publishedAt: postStats.publishedAt,
  permalink: postStats.permalink,
  thumbnailKey: postStats.thumbnailKey,
  metrics: postStats.metrics,
  fetchedAt: postStats.fetchedAt,
  nextFetchAt: postStats.nextFetchAt,
}

type PostRow = Omit<PostStatsRecord, 'mediaType' | 'metrics'> & {
  mediaType: string
  metrics: unknown
}

/** Only finite numbers: what the column holds was written by Feedway, but jsonb is any JSON. */
function metricsOf(value: unknown): MetricValues {
  const out: MetricValues = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out
  for (const [name, n] of Object.entries(value))
    if (typeof n === 'number' && Number.isFinite(n)) out[name] = n
  return out
}

const toPost = (r: PostRow): PostStatsRecord => ({
  ...r,
  mediaType: r.mediaType as InsightsMediaKindName,
  metrics: metricsOf(r.metrics),
})

const stateColumns = {
  lastRoundAt: insightsAccountState.lastRoundAt,
  lastStatus: insightsAccountState.lastStatus,
  historyBefore: insightsAccountState.historyBefore,
  historyDone: insightsAccountState.historyDone,
  mediaCursor: insightsAccountState.mediaCursor,
  mediaDone: insightsAccountState.mediaDone,
  historyDay: insightsAccountState.historyDay,
  historyCalls: insightsAccountState.historyCalls,
  refreshedAt: insightsAccountState.refreshedAt,
  listedUntil: insightsAccountState.listedUntil,
  daysUntil: insightsAccountState.daysUntil,
}

/** A list of ids kept in `jsonb`: only strings, null when it is not a list. */
function idsOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return value.filter((v): v is string => typeof v === 'string')
}

const settingsColumns = {
  reportAccounts: insightsReportSettings.reportAccounts,
  reportSections: insightsReportSettings.reportSections,
  note: insightsReportSettings.note,
  shareInLink: insightsReportSettings.shareInLink,
  linkAccounts: insightsReportSettings.linkAccounts,
  linkSections: insightsReportSettings.linkSections,
  updatedAt: insightsReportSettings.updatedAt,
}

const toSettings = (r: {
  reportAccounts: unknown
  reportSections: unknown
  note: string
  shareInLink: boolean
  linkAccounts: unknown
  linkSections: unknown
  updatedAt: Date | null
}): InsightsReportSettingsRecord => ({
  reportAccounts: idsOf(r.reportAccounts),
  reportSections: idsOf(r.reportSections),
  note: r.note,
  shareInLink: r.shareInLink,
  linkAccounts: idsOf(r.linkAccounts),
  linkSections: idsOf(r.linkSections),
  updatedAt: r.updatedAt,
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function drizzleInsights(db: DbExecutor): InsightsRepository {
  const ofAccount = (organizationId: string, accountId: string) =>
    and(
      eq(insightsAccountState.organizationId, organizationId),
      eq(insightsAccountState.socialAccountId, accountId),
    )
  const postOf = (organizationId: string, id: string) =>
    and(eq(postStats.organizationId, organizationId), eq(postStats.id, id))

  return {
    async state(organizationId, accountId) {
      const [row] = await db
        .select({
          lastRoundAt: insightsAccountState.lastRoundAt,
          lastStatus: insightsAccountState.lastStatus,
          historyBefore: insightsAccountState.historyBefore,
          historyDone: insightsAccountState.historyDone,
          mediaCursor: insightsAccountState.mediaCursor,
          mediaDone: insightsAccountState.mediaDone,
          historyDay: insightsAccountState.historyDay,
          historyCalls: insightsAccountState.historyCalls,
          refreshedAt: insightsAccountState.refreshedAt,
          listedUntil: insightsAccountState.listedUntil,
          daysUntil: insightsAccountState.daysUntil,
        })
        .from(insightsAccountState)
        .where(ofAccount(organizationId, accountId))
      return row ?? { ...EMPTY_STATE }
    },

    async saveState(organizationId, accountId, patch) {
      await db
        .insert(insightsAccountState)
        .values({ organizationId, socialAccountId: accountId, ...patch })
        .onConflictDoUpdate({
          target: [insightsAccountState.organizationId, insightsAccountState.socialAccountId],
          set: { ...patch, updatedAt: sql`now()` },
        })
    },

    async claimRefresh(organizationId, accountId, now, since) {
      const rows = await db
        .insert(insightsAccountState)
        .values({ organizationId, socialAccountId: accountId, refreshedAt: now })
        .onConflictDoUpdate({
          target: [insightsAccountState.organizationId, insightsAccountState.socialAccountId],
          set: { refreshedAt: now, updatedAt: sql`now()` },
          setWhere: sql`${insightsAccountState.refreshedAt} is null or ${insightsAccountState.refreshedAt} <= ${since}`,
        })
        .returning({ at: insightsAccountState.refreshedAt })
      return rows.length > 0
    },

    async saveDays(organizationId, accountId, days, at) {
      if (days.length === 0) return
      await db
        .insert(accountStatsDaily)
        .values(
          days.map((d) => ({
            organizationId,
            socialAccountId: accountId,
            day: d.day,
            metrics: d.metrics,
            fetchedAt: at,
          })),
        )
        .onConflictDoUpdate({
          target: [
            accountStatsDaily.organizationId,
            accountStatsDaily.socialAccountId,
            accountStatsDaily.day,
          ],
          set: { metrics: sql`excluded.metrics`, fetchedAt: sql`excluded.fetched_at` },
        })
    },

    async saveFollowers(organizationId, accountId, { day, followers, at }) {
      await db
        .insert(accountFollowers)
        .values({ organizationId, socialAccountId: accountId, readAt: at, followers })
        .onConflictDoNothing()
      await db
        .insert(accountStatsDaily)
        .values({ organizationId, socialAccountId: accountId, day, followers, fetchedAt: at })
        .onConflictDoUpdate({
          target: [
            accountStatsDaily.organizationId,
            accountStatsDaily.socialAccountId,
            accountStatsDaily.day,
          ],
          set: { followers },
        })
    },

    async savePeriod(organizationId, accountId, period, at) {
      await db
        .insert(accountStatsPeriod)
        .values({ organizationId, socialAccountId: accountId, ...period, fetchedAt: at })
        .onConflictDoUpdate({
          target: [
            accountStatsPeriod.organizationId,
            accountStatsPeriod.socialAccountId,
            accountStatsPeriod.period,
            accountStatsPeriod.fromDay,
            accountStatsPeriod.toDay,
          ],
          set: { metrics: sql`excluded.metrics`, fetchedAt: sql`excluded.fetched_at` },
        })
    },

    async addPosts(organizationId, accountId, posts) {
      if (posts.length === 0) return []
      const externalIds = posts.map((p) => p.externalMediaId)
      const known = new Set(
        (
          await db
            .select({ externalMediaId: postStats.externalMediaId })
            .from(postStats)
            .where(
              and(
                eq(postStats.organizationId, organizationId),
                eq(postStats.socialAccountId, accountId),
                inArray(postStats.externalMediaId, externalIds),
              ),
            )
        ).map((r) => r.externalMediaId),
      )
      const rows = await db
        .insert(postStats)
        .values(
          posts.map((p) => ({
            id: p.id,
            organizationId,
            socialAccountId: accountId,
            externalMediaId: p.externalMediaId,
            postTargetId: p.postTargetId,
            mediaType: p.mediaType,
            publishedAt: p.publishedAt,
            permalink: p.permalink,
            nextFetchAt: p.nextFetchAt,
          })),
        )
        .onConflictDoUpdate({
          target: [postStats.organizationId, postStats.socialAccountId, postStats.externalMediaId],
          set: {
            permalink: sql`coalesce(excluded.permalink, ${postStats.permalink})`,
            publishedAt: sql`coalesce(excluded.published_at, ${postStats.publishedAt})`,
            postTargetId: sql`coalesce(${postStats.postTargetId}, excluded.post_target_id)`,
          },
        })
        .returning(postColumns)
      return rows.filter((r) => !known.has(r.externalMediaId)).map(toPost)
    },

    async findPost(organizationId, id) {
      if (!UUID.test(id)) return null
      const [row] = await db.select(postColumns).from(postStats).where(postOf(organizationId, id))
      return row ? toPost(row) : null
    },

    async unreadPosts(organizationId, accountId, limit) {
      const rows = await db
        .select(postColumns)
        .from(postStats)
        .where(
          and(
            eq(postStats.organizationId, organizationId),
            eq(postStats.socialAccountId, accountId),
            isNull(postStats.fetchedAt),
            isNull(postStats.nextFetchAt),
          ),
        )
        .orderBy(sql`${postStats.publishedAt} desc nulls last`, desc(postStats.id))
        .limit(limit)
      return rows.map(toPost)
    },

    async duePosts(organizationId, now, limit) {
      return db
        .select({ id: postStats.id, socialAccountId: postStats.socialAccountId })
        .from(postStats)
        .where(
          and(
            eq(postStats.organizationId, organizationId),
            isNotNull(postStats.nextFetchAt),
            lte(postStats.nextFetchAt, now),
          ),
        )
        .orderBy(asc(postStats.nextFetchAt))
        .limit(limit)
    },

    async savePostReading(organizationId, id, reading) {
      await db
        .update(postStats)
        .set({
          ...(reading.metrics === null
            ? {}
            : { metrics: sql`${postStats.metrics} || ${JSON.stringify(reading.metrics)}::jsonb` }),
          ...(reading.at === null ? {} : { fetchedAt: reading.at }),
          nextFetchAt: reading.nextFetchAt,
        })
        .where(postOf(organizationId, id))
    },

    async setThumbnail(organizationId, id, key) {
      const [before] = await db
        .select({ key: postStats.thumbnailKey })
        .from(postStats)
        .where(postOf(organizationId, id))
        .for('update')
      if (!before) return null
      await db.update(postStats).set({ thumbnailKey: key }).where(postOf(organizationId, id))
      return { previous: before.key }
    },

    async days(organizationId, accountIds, fromDay, toDay) {
      if (accountIds.length === 0) return []
      const rows = await db
        .select({
          accountId: accountStatsDaily.socialAccountId,
          day: accountStatsDaily.day,
          followers: accountStatsDaily.followers,
          metrics: accountStatsDaily.metrics,
          fetchedAt: accountStatsDaily.fetchedAt,
        })
        .from(accountStatsDaily)
        .where(
          and(
            eq(accountStatsDaily.organizationId, organizationId),
            inArray(accountStatsDaily.socialAccountId, [...accountIds]),
            gte(accountStatsDaily.day, fromDay),
            lte(accountStatsDaily.day, toDay),
          ),
        )
        .orderBy(asc(accountStatsDaily.day))
      return rows.map((r) => ({ ...r, metrics: metricsOf(r.metrics) }))
    },

    async periodTotals(organizationId, accountIds, spans) {
      if (accountIds.length === 0 || spans.length === 0) return []
      const rows = await db
        .select({
          accountId: accountStatsPeriod.socialAccountId,
          fromDay: accountStatsPeriod.fromDay,
          toDay: accountStatsPeriod.toDay,
          metrics: accountStatsPeriod.metrics,
          fetchedAt: accountStatsPeriod.fetchedAt,
        })
        .from(accountStatsPeriod)
        .where(
          and(
            eq(accountStatsPeriod.organizationId, organizationId),
            inArray(accountStatsPeriod.socialAccountId, [...accountIds]),
            or(
              ...spans.map((p) =>
                and(
                  eq(accountStatsPeriod.fromDay, p.fromDay),
                  eq(accountStatsPeriod.toDay, p.toDay),
                ),
              ),
            ),
          ),
        )
        // the latest reading first, whichever period kind saved it
        .orderBy(desc(accountStatsPeriod.fetchedAt))
      return rows.map((r) => ({ ...r, metrics: metricsOf(r.metrics) }))
    },

    async postsPublished(organizationId, accountIds, from, to, limit) {
      if (accountIds.length === 0) return []
      const rows = await db
        .select(postColumns)
        .from(postStats)
        .where(
          and(
            eq(postStats.organizationId, organizationId),
            inArray(postStats.socialAccountId, [...accountIds]),
            gte(postStats.publishedAt, from),
            lt(postStats.publishedAt, to),
          ),
        )
        .orderBy(desc(postStats.publishedAt), desc(postStats.id))
        .limit(limit)
      return rows.map(toPost)
    },

    async states(organizationId, accountIds) {
      const out = new Map<string, InsightsAccountState>()
      if (accountIds.length === 0) return out
      const rows = await db
        .select({ accountId: insightsAccountState.socialAccountId, ...stateColumns })
        .from(insightsAccountState)
        .where(
          and(
            eq(insightsAccountState.organizationId, organizationId),
            inArray(insightsAccountState.socialAccountId, [...accountIds]),
          ),
        )
      for (const id of accountIds) out.set(id, { ...EMPTY_STATE })
      for (const { accountId, ...state } of rows) out.set(accountId, state)
      return out
    },

    async firstDays(organizationId, accountIds) {
      const out = new Map<string, string>()
      if (accountIds.length === 0) return out
      const rows = await db
        .select({
          accountId: accountStatsDaily.socialAccountId,
          day: sql<string>`min(${accountStatsDaily.day})::text`,
        })
        .from(accountStatsDaily)
        .where(
          and(
            eq(accountStatsDaily.organizationId, organizationId),
            inArray(accountStatsDaily.socialAccountId, [...accountIds]),
            // a day the history read empty (Meta has nothing that far back), or one with the
            // followers alone, has no numbers to add up
            sql`${accountStatsDaily.metrics} <> '{}'::jsonb`,
          ),
        )
        .groupBy(accountStatsDaily.socialAccountId)
      for (const r of rows) out.set(r.accountId, r.day)
      return out
    },

    async postsOfTargets(organizationId, targetIds) {
      const ids = targetIds.filter((id) => UUID.test(id))
      if (ids.length === 0) return []
      const rows = await db
        .select(postColumns)
        .from(postStats)
        .where(
          and(eq(postStats.organizationId, organizationId), inArray(postStats.postTargetId, ids)),
        )
      return rows.map(toPost)
    },

    async reportSettings(organizationId, workspaceId) {
      const [row] = await db
        .select(settingsColumns)
        .from(insightsReportSettings)
        .where(
          and(
            eq(insightsReportSettings.organizationId, organizationId),
            eq(insightsReportSettings.workspaceId, workspaceId),
          ),
        )
      return row ? toSettings(row) : null
    },

    async saveReportSettings(organizationId, workspaceId, patch, userId) {
      const values = { ...patch, updatedBy: userId }
      const [row] = await db
        .insert(insightsReportSettings)
        .values({ organizationId, workspaceId, ...values })
        .onConflictDoUpdate({
          target: [insightsReportSettings.organizationId, insightsReportSettings.workspaceId],
          set: { ...values, updatedAt: sql`now()` },
        })
        .returning(settingsColumns)
      if (!row) throw new Error('insights_report_settings: nothing saved')
      return toSettings(row)
    },

    async thumbnailKeysOf(organizationId, accountIds) {
      if (accountIds.length === 0) return []
      const rows = await db
        .select({ key: postStats.thumbnailKey })
        .from(postStats)
        .where(
          and(
            eq(postStats.organizationId, organizationId),
            inArray(postStats.socialAccountId, [...accountIds]),
            isNotNull(postStats.thumbnailKey),
          ),
        )
      return rows.flatMap((r) => (r.key === null ? [] : [r.key]))
    },
  }
}
