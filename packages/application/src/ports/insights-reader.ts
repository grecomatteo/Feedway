import type { ConnectionKind, Platform } from '@app/domain'
import type { ConnectionCredentials, PlatformLoad } from './platform-connector.js'

// The statistics of an account and its posts (plan 12b, Task S1): the only way the `insights`
// module talks to a platform, as publishing does with `PlatformPublisher` (§18.6). The numbers
// keep the platform's own names (`metrics`): the domain translates them in one place.

/** The account whose statistics are read, as the platform knows it. */
export interface InsightsAccount {
  platform: Platform
  externalId: string
}

/** A published post or story as the statistics list it. `post`: a Page's post of any kind. */
export type InsightsMediaKind = 'image' | 'video' | 'carousel' | 'reel' | 'story' | 'post'

export interface InsightsMedia {
  externalId: string
  kind: InsightsMediaKind
  publishedAt: Date | null
  permalink: string | null
  /** The platform's address of its picture (a video's cover): never leaves the server. */
  pictureUrl: string | null
}

/** Numbers by the platform's metric name. */
export type MetricValues = Record<string, number>

/**
 * One day's numbers (`YYYY-MM-DD`). Whose day it is says the session's `dayCut`: the agency's
 * (midnight to midnight in its zone, Instagram) or the platform's (a Page: Meta's Pacific day).
 */
export interface DailyMetrics {
  day: string
  metrics: MetricValues
}

/**
 * Why a reading gave nothing. `permission_missing`: the connection lacks the statistics
 * permission; `rejected`: the token or the account is refused; `gone`: the post is no longer
 * there (a story after 24 hours); `not_enough_viewers`: a story seen by fewer than 5 people;
 * `rate_limited`: the platform's limits; `unavailable`: no answer, or an error that may pass.
 * A story's `not_enough_viewers` is the platform's answer for a missing permission too: when the
 * account's other readings say `permission_missing`, that is what it is.
 */
export type InsightsFailure =
  'permission_missing' | 'rejected' | 'gone' | 'not_enough_viewers' | 'rate_limited' | 'unavailable'

/**
 * A reading. `unavailable`: the metrics the platform did not give (a name it no longer knows,
 * fewer than 100 followers): «not available», never an error. `calls`: requests made, for the
 * nightly cap. `load`: the platform's counters of the last answer (§8.6).
 */
export type InsightsRead<T> =
  | { ok: true; value: T; unavailable: string[]; calls: number; load: PlatformLoad | null }
  | { ok: false; reason: InsightsFailure; calls: number; load: PlatformLoad | null }

/**
 * The days `fromDay`–`toDay`, at most `MAX_DAILY_DAYS`; `timeZone` cuts them where the platform
 * lets Feedway choose (`dayCut: 'requested'`). A longer range is refused before any call.
 */
export interface DayRange {
  fromDay: string
  toDay: string
  timeZone: string
}

/** The days one `daily` reading takes at most: a longer range is read in pieces. */
export const MAX_DAILY_DAYS = 30

/** A page of posts, newest first; `next` reads the older ones (null: no more). */
export interface MediaPage {
  media: InsightsMedia[]
  next: string | null
}

/**
 * The readings of one account, with one connection's credentials: a session reads what it needs
 * once (a Page's token) and is thrown away with the job.
 */
export interface InsightsSession {
  /** Where the days of `daily` are cut: at the agency's midnight, or as the platform cuts them. */
  readonly dayCut: 'requested' | 'platform'
  /** The longest range `totals` takes, in days; a longer one is refused before any call. */
  readonly maxTotalsDays: number
  /** The account's numbers day by day. */
  daily(range: DayRange): Promise<InsightsRead<DailyMetrics[]>>
  /** The totals the platform gives for the whole range (reach is never a sum of days). */
  totals(range: { since: Date; until: Date }): Promise<InsightsRead<MetricValues>>
  /** Followers now; the platform keeps no history of it. */
  followers(): Promise<InsightsRead<{ followers: number | null }>>
  /**
   * The posts published from `since` on, newest first, a page at a time (`after`: the `next` of
   * the page before): also those that did not go out from Feedway. Stories are not here.
   */
  recentMedia(input: { since: Date; after?: string }): Promise<InsightsRead<MediaPage>>
  /** The stories up now (24 hours), also those published elsewhere. */
  activeStories(): Promise<InsightsRead<InsightsMedia[]>>
  /** One post's numbers, the metrics of its kind. */
  mediaInsights(
    media: Pick<InsightsMedia, 'externalId' | 'kind'>,
  ): Promise<InsightsRead<MetricValues>>
}

export interface InsightsReader {
  /** `signal`: the job's, so a worker that stops stops the readings too. */
  open(
    credentials: ConnectionCredentials,
    account: InsightsAccount,
    opts?: { signal?: AbortSignal },
  ): InsightsSession
}

/** The kinds that read statistics, as `runtime.ts` builds them; a kind left out has none. */
export type InsightsReaders = { readonly [K in ConnectionKind]?: InsightsReader }
