import type { InsightsMediaKindName, InsightsPeriod } from '@app/domain'
import type { MetricValues } from './insights-reader.js'

// The statistics Feedway keeps (plan 12b, Task S2): per account, never per client, because an
// account may be in more clients. Every method filters by the agency in SQL too; row level
// security is the second barrier.

/** How far an account's collection has gone (`insights_account_state`). */
export interface InsightsAccountState {
  lastRoundAt: Date | null
  /** The last reading's outcome: `ok`, a failure of the reader, or `waiting` (usage high). */
  lastStatus: string | null
  /** The oldest day of the daily history read; null: not started. */
  historyBefore: string | null
  historyDone: boolean
  /** Where the list of the old posts goes on; null with `mediaDone`: all listed. */
  mediaCursor: string | null
  mediaDone: boolean
  /** The day (agency's) the history's calls are counted for, and the calls made on it. */
  historyDay: string | null
  historyCalls: number
  refreshedAt: Date | null
  /** Until when the posts were listed whole: the next round lists from here (less a margin). */
  listedUntil: Date | null
  /** The last day (agency's) the rounds read: the days missed since are read by the next one. */
  daysUntil: string | null
}

export type InsightsAccountStatePatch = Partial<InsightsAccountState>

/** A post of the statistics, as `post_stats` keeps it. */
export interface PostStatsRecord {
  id: string
  organizationId: string
  socialAccountId: string
  externalMediaId: string
  postTargetId: string | null
  mediaType: InsightsMediaKindName
  publishedAt: Date | null
  permalink: string | null
  thumbnailKey: string | null
  metrics: MetricValues
  fetchedAt: Date | null
  nextFetchAt: Date | null
}

/** A post as the platform listed it. */
export interface NewPostStats {
  id: string
  externalMediaId: string
  mediaType: InsightsMediaKindName
  publishedAt: Date | null
  permalink: string | null
  /** The destination of Feedway it went out from, if any. */
  postTargetId: string | null
  /** When to read it first; null: the history reads it. */
  nextFetchAt: Date | null
}

export interface InsightsRepository {
  /** The account's state, or the empty one when nothing was collected yet. */
  state(organizationId: string, accountId: string): Promise<InsightsAccountState>
  saveState(
    organizationId: string,
    accountId: string,
    patch: InsightsAccountStatePatch,
  ): Promise<void>
  /**
   * «Aggiorna ora» (Matteo, 4/12): notes the refresh at `now` unless one was noted after
   * `since`; true when this call noted it. Atomic: two clicks at once make one refresh.
   */
  claimRefresh(organizationId: string, accountId: string, now: Date, since: Date): Promise<boolean>
  /** Meta's numbers of these days, replacing the ones read before; the followers stay. */
  saveDays(
    organizationId: string,
    accountId: string,
    days: readonly { day: string; metrics: MetricValues }[],
    at: Date,
  ): Promise<void>
  /** A reading of the followers, kept as it is and as the followers of `day`. */
  saveFollowers(
    organizationId: string,
    accountId: string,
    reading: { day: string; followers: number; at: Date },
  ): Promise<void>
  /** Meta's totals of a period, replacing the ones read before for the same days. */
  savePeriod(
    organizationId: string,
    accountId: string,
    period: { period: InsightsPeriod; fromDay: string; toDay: string; metrics: MetricValues },
    at: Date,
  ): Promise<void>
  /**
   * The posts not known yet; a post already known keeps its row (its address and date are
   * refreshed, and its destination set if it had none). Returns the new ones.
   */
  addPosts(
    organizationId: string,
    accountId: string,
    posts: readonly NewPostStats[],
  ): Promise<PostStatsRecord[]>
  findPost(organizationId: string, id: string): Promise<PostStatsRecord | null>
  /** The account's posts never read, newest first: what the history reads. */
  unreadPosts(organizationId: string, accountId: string, limit: number): Promise<PostStatsRecord[]>
  /** The agency's posts to read again by `now`, the most overdue first. */
  duePosts(
    organizationId: string,
    now: Date,
    limit: number,
  ): Promise<Pick<PostStatsRecord, 'id' | 'socialAccountId'>[]>
  /** A reading of a post: the metrics given replace those read before, the others stay. */
  savePostReading(
    organizationId: string,
    id: string,
    reading: { metrics: MetricValues | null; at: Date | null; nextFetchAt: Date | null },
  ): Promise<void>
  /** The post's thumbnail; returns the key it replaces, or null when there is no such post. */
  setThumbnail(
    organizationId: string,
    id: string,
    key: string,
  ): Promise<{ previous: string | null } | null>
  /** The thumbnails' keys these accounts' posts still name (the night's clean-up). */
  thumbnailKeysOf(organizationId: string, accountIds: readonly string[]): Promise<string[]>
}
