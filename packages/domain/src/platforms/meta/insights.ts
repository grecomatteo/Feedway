// The names of the statistics Feedway asks Meta for (plan 12b, «Meta: cosa si può leggere oggi»),
// from Meta's reference for Graph API v27.0 read on 3/12/2026. Feedway calls
// `META_GRAPH_VERSION`: every name is checked with real calls (S1) and a name Meta no longer
// knows becomes «not available», never an error. Kept with Meta's own names: the panel's numbers
// are translated in one place (S3).

/**
 * An Instagram profile's totals over a range (`metric_type=total_value`, `period=day`).
 * `impressions` was removed on 21/4/2025; `follows_and_unfollows` needs 100 followers.
 * `profile_views` (the panel's «Visite al profilo») is in Meta's list, not verified on v25.0: if
 * Meta refuses it, it becomes «not available» and the rest is read.
 */
export const IG_ACCOUNT_METRICS = [
  'views',
  'reach',
  'accounts_engaged',
  'total_interactions',
  'likes',
  'comments',
  'shares',
  'saves',
  'replies',
  'reposts',
  'profile_views',
  'profile_links_taps',
  'follows_and_unfollows',
] as const

/** What Instagram calls a published media, for the metrics it has. */
export type IgMediaKind = 'feed' | 'reel' | 'story'

const IG_MEDIA_METRICS: Record<IgMediaKind, readonly string[]> = {
  // images and carousels (no insights for a carousel's single items)
  feed: [
    'views',
    'reach',
    'likes',
    'comments',
    'shares',
    'saved',
    'total_interactions',
    'profile_visits',
    'follows',
  ],
  reel: [
    'views',
    'reach',
    'likes',
    'comments',
    'shares',
    'saved',
    'total_interactions',
    'ig_reels_avg_watch_time',
  ],
  // stories: only for 24 hours, and Meta refuses them below 5 viewers
  story: [
    'views',
    'reach',
    'replies',
    'shares',
    'total_interactions',
    'navigation',
    'profile_visits',
    'follows',
  ],
}

/** The metrics of one Instagram media (`GET /{media}/insights`). */
export const igMediaMetrics = (kind: IgMediaKind): readonly string[] => IG_MEDIA_METRICS[kind]

/**
 * A Page's metrics, day by day (`period=day`) and over a range (`period=total_over_range`).
 * Since 15/11/2025 `impressions` and the Page's «fans» are gone: views and follows instead. The
 * names come from third-party sources too: not verified.
 */
export const FB_PAGE_METRICS = [
  'page_media_view',
  'page_total_media_view_unique',
  'page_post_engagements',
  'page_daily_follows_unique',
  'page_daily_unfollows_unique',
] as const

/** A Page post's metrics (`GET /{post}/insights`); reactions, comments and shares are fields. */
export const FB_POST_METRICS = [
  'post_media_view',
  'post_total_media_view_unique',
  'post_clicks',
] as const

/** The names Feedway gives the counts it reads from a Page post's own fields. */
export const FB_POST_FIELD_METRICS = ['reactions', 'comments', 'shares'] as const
