// Meta's names → the panel's numbers, in one place (plan 12b, «Tabelle»): the tables keep Meta's
// own names, because Meta changes them (impressions → views). A name Meta no longer gives makes
// the number «not available» (null), never an error and never a zero.

export type InsightsPlatform = 'instagram' | 'facebook'

/** The account's numbers of the page, in the order of the tiles (tavole S0, scelta 4). */
export const ACCOUNT_NUMBERS = [
  'followers',
  'views',
  'reach',
  'interactions',
  'profileVisits',
  'contactTaps',
] as const
export type AccountNumber = (typeof ACCOUNT_NUMBERS)[number]

/** The interactions by kind; a Page has no saves, and its «likes» are reactions. */
export const INTERACTION_KINDS = ['likes', 'comments', 'shares', 'saves'] as const
export type InteractionKind = (typeof INTERACTION_KINDS)[number]

/** The numbers summed over the days (reach never is: Meta's total of the period). */
export type DailyNumber = Exclude<AccountNumber, 'followers' | 'reach'> | InteractionKind

const DAILY_SOURCES: Record<InsightsPlatform, Partial<Record<DailyNumber, string>>> = {
  instagram: {
    views: 'views',
    interactions: 'total_interactions',
    profileVisits: 'profile_views',
    contactTaps: 'profile_links_taps',
    likes: 'likes',
    comments: 'comments',
    shares: 'shares',
    saves: 'saves',
  },
  // a Page: likes, comments and shares come from its posts (no daily numbers for them)
  facebook: {
    views: 'page_media_view',
    interactions: 'page_post_engagements',
  },
}

/** The reach of a period, from Meta's total (it is never the sum of the days). */
const REACH_SOURCE: Record<InsightsPlatform, string> = {
  instagram: 'reach',
  facebook: 'page_total_media_view_unique',
}

export type MetricsRecord = Readonly<Record<string, unknown>>

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** One day's number, or null when Meta did not give it. */
export function dailyNumber(
  platform: InsightsPlatform,
  key: DailyNumber,
  metrics: MetricsRecord,
): number | null {
  const name = DAILY_SOURCES[platform][key]
  return name ? num(metrics[name]) : null
}

/** Whether the platform has the number at all (a Page has no profile visits). */
export const hasDailyNumber = (platform: InsightsPlatform, key: DailyNumber): boolean =>
  DAILY_SOURCES[platform][key] !== undefined

/** The reach of a period's totals, or null. */
export const periodReach = (platform: InsightsPlatform, totals: MetricsRecord): number | null =>
  num(totals[REACH_SOURCE[platform]])

/** A post's numbers, by the panel's names. */
export const POST_NUMBERS = [
  'views',
  'reach',
  'interactions',
  'likes',
  'comments',
  'shares',
  'saves',
  'replies',
  'profileVisits',
  'newFollowers',
  'clicks',
] as const
export type PostNumber = (typeof POST_NUMBERS)[number]

const POST_SOURCES: Record<InsightsPlatform, Partial<Record<PostNumber, string>>> = {
  instagram: {
    views: 'views',
    reach: 'reach',
    interactions: 'total_interactions',
    likes: 'likes',
    comments: 'comments',
    shares: 'shares',
    saves: 'saved',
    replies: 'replies',
    profileVisits: 'profile_visits',
    newFollowers: 'follows',
  },
  facebook: {
    views: 'post_media_view',
    reach: 'post_total_media_view_unique',
    likes: 'reactions',
    comments: 'comments',
    shares: 'shares',
    clicks: 'post_clicks',
  },
}

/** A post's numbers that Meta gave; a Page post's interactions are its reactions, comments and shares. */
export function postNumbers(
  platform: InsightsPlatform,
  metrics: MetricsRecord,
): Partial<Record<PostNumber, number>> {
  const out: Partial<Record<PostNumber, number>> = {}
  for (const key of POST_NUMBERS) {
    const name = POST_SOURCES[platform][key]
    const value = name ? num(metrics[name]) : null
    if (value !== null) out[key] = value
  }
  if (platform === 'facebook') {
    const parts = [out.likes, out.comments, out.shares].filter((v) => v !== undefined)
    if (parts.length > 0) out.interactions = parts.reduce((a, b) => a + b, 0)
  }
  return out
}

/**
 * Instagram's views are the account's on Instagram only; the Instagram app adds those on
 * Facebook (point 16 of the 0.20.0 test), so its total is higher: said beside the number.
 */
export const INSIGHTS_INSTAGRAM_VIEWS_NOTE =
  'Le visualizzazioni di Instagram sono solo quelle su Instagram: l’app di Instagram aggiunge anche quelle su Facebook, quindi lì il totale può essere più alto.'

/**
 * `profile_links_taps` counts the taps on the profile's address, call, email and message buttons,
 * not on the link in the bio, which Meta does not give (point 15 of the 0.20.0 test).
 */
export const INSIGHTS_CONTACT_TAPS_NOTE =
  'Tocchi sui contatti: indirizzo, chiamata, email e messaggio del profilo Instagram. Meta non dà i clic sul link in biografia.'
