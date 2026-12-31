import { z } from 'zod'
import { Id, OrgSlug, Timestamp } from './common.js'
import { defineContract, FileResponse } from './define.js'

// The statistics (plan 12b, Task S3): what Feedway kept of Meta's numbers for the client's
// accounts and posts. Who sees the client sees them (`insights.read`); the module off, or a
// client not seen, is 404. No call to Meta but the totals of a period Feedway lacks (scelta 12)
// and «Aggiorna» (scelta 13), at most once every 5 minutes for a client or a post.

const Platform = z.enum(['instagram', 'facebook'])
const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Span = z.object({ from: LocalDate, to: LocalDate })
const MediaKind = z.enum(['image', 'video', 'carousel', 'reel', 'story', 'post'])
const Count = z.number()

/** `previous`: the number before, too small for a percentage («prima: N») */
const Change = z
  .object({ kind: z.enum(['percent', 'count', 'previous']), value: z.number() })
  .nullable()
/** null: Meta did not give it for this period («non disponibile») */
const NumberWithChange = z.object({
  value: Count.nullable(),
  previous: Count.nullable(),
  change: Change,
})

const Series = z.array(Count.nullable())

const AccountSummary = z.object({
  /** the first day kept, when the period starts before it: the sums are of the days from there */
  partialFrom: LocalDate.nullable(),
  numbers: z.object({
    followers: NumberWithChange,
    views: NumberWithChange,
    reach: NumberWithChange,
    interactions: NumberWithChange,
    profileVisits: NumberWithChange,
    contactTaps: NumberWithChange,
  }),
  followersGained: Count.nullable(),
  followersFrom: Count.nullable(),
  interactions: z.object({
    likes: NumberWithChange,
    comments: NumberWithChange,
    shares: NumberWithChange,
    saves: NumberWithChange,
  }),
  posts: NumberWithChange,
  stories: z.number().int(),
  byType: z.array(
    z.object({
      type: MediaKind,
      posts: z.number().int(),
      avgViews: Count.nullable(),
      avgInteractions: Count.nullable(),
    }),
  ),
  series: z.object({
    days: z.array(LocalDate),
    followers: Series,
    views: Series,
    reach: Series,
  }),
})

const PostNumbers = z
  .object({
    views: Count,
    reach: Count,
    interactions: Count,
    likes: Count,
    comments: Count,
    shares: Count,
    saves: Count,
    replies: Count,
    profileVisits: Count,
    newFollowers: Count,
    clicks: Count,
  })
  .partial()

export const InsightsAccount = z.object({
  id: Id,
  platform: Platform,
  name: z.string(),
  username: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  /**
   * `arriving`: nothing collected yet; `permission_missing`: the connection lacks Meta's
   * statistics permission; `rejected`: Meta refused the token; `waiting`: Meta's usage was high;
   * `unavailable`: the last reading failed
   */
  status: z.enum(['ok', 'arriving', 'permission_missing', 'rejected', 'waiting', 'unavailable']),
  /** the last round that went well, or the last day read */
  readAt: Timestamp.nullable(),
  /** a round that failed after `readAt`, when `status` does not say it already */
  failedAt: Timestamp.nullable(),
  /** «Aggiorna» can be used again from here; null: now */
  refreshAfter: Timestamp.nullable(),
  fewFollowers: z.boolean(),
  summary: AccountSummary,
})
export type InsightsAccount = z.infer<typeof InsightsAccount>

export const InsightsTopPost = z.object({
  /** the row of the statistics: its thumbnail is `…/insights/posts/{id}/thumbnail` */
  id: Id,
  accountId: Id,
  platform: Platform,
  kind: MediaKind,
  publishedAt: Timestamp.nullable(),
  /** the post on Instagram or Facebook */
  permalink: z.string().nullable(),
  thumbnail: z.boolean(),
  /** the first line of the caption, for a post of Feedway of this client */
  title: z.string().nullable(),
  /** the post of Feedway of this client */
  postId: Id.nullable(),
  numbers: PostNumbers,
})
export type InsightsTopPost = z.infer<typeof InsightsTopPost>

const AllSummary = z.object({
  partialFrom: LocalDate.nullable(),
  followers: NumberWithChange,
  interactions: NumberWithChange,
  posts: NumberWithChange,
})

export const ClientInsights = z.object({
  timeZone: z.string(),
  today: LocalDate,
  period: Span,
  previous: Span,
  firstDay: LocalDate.nullable(),
  /** all the client's accounts, also when the page shows one */
  profiles: z.array(
    z.object({
      id: Id,
      platform: Platform,
      name: z.string(),
      username: z.string().nullable(),
      permissionMissing: z.boolean(),
    }),
  ),
  accounts: z.array(InsightsAccount),
  all: AllSummary,
  topPosts: z.array(InsightsTopPost),
  /** a Page's days are Meta's (Pacific time) */
  platformDays: z.boolean(),
})
export type ClientInsights = z.infer<typeof ClientInsights>

export const INSIGHTS_PERIOD_KINDS = [
  'last_7',
  'last_28',
  'last_90',
  'this_month',
  'last_month',
  'this_year',
  'custom',
] as const

const accountList = z
  .string()
  .max(2000)
  .transform((v) => v.split(',').filter((x) => x !== ''))
  .pipe(z.array(Id).max(50))
  .optional()

export const InsightsQuery = {
  period: z.enum(INSIGHTS_PERIOD_KINDS).optional(),
  /** with `period=custom`: the first and last day, both included */
  from: LocalDate.optional(),
  to: LocalDate.optional(),
  /** some of the client's accounts; others are ignored */
  accounts: accountList,
}

const WorkspaceParams = z.strictObject({ org: OrgSlug, id: Id })

export const clientInsightsRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights',
  summary:
    'Le statistiche del cliente in un periodo: numeri con il confronto col periodo prima, andamento giorno per giorno, post migliori',
  request: {
    params: WorkspaceParams,
    query: z.strictObject({
      ...InsightsQuery,
      order: z.enum(['interactions', 'views', 'reach']).optional(),
    }),
  },
  response: ClientInsights,
  auth: 'session',
  scope: 'organization',
})

export const InsightsRefreshAnswer = z.object({
  /** `queued`: Meta is asked now; `busy`: Meta's usage of the accounts is high, try later */
  status: z.enum(['queued', 'busy']),
  /** «Aggiorna» can be used again from here */
  refreshAfter: Timestamp.nullable(),
})

export const clientInsightsRefreshRoute = defineContract({
  method: 'POST',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/refresh',
  summary:
    'Aggiorna ora: chiede subito a Meta i numeri degli account del cliente, al massimo una volta ogni 5 minuti (429 con l’ora in cui si può riprovare)',
  request: { params: WorkspaceParams },
  response: InsightsRefreshAnswer,
  auth: 'session',
  scope: 'organization',
})

const PostStatsParams = z.strictObject({ org: OrgSlug, id: Id, statsId: Id })

export const insightsPostRefreshRoute = defineContract({
  method: 'POST',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/posts/{statsId}/refresh',
  summary:
    'Aggiorna ora un post: chiede subito a Meta i suoi numeri, al massimo una volta ogni 5 minuti (429 con l’ora in cui si può riprovare)',
  request: { params: PostStatsParams },
  response: InsightsRefreshAnswer,
  auth: 'session',
  scope: 'organization',
})

export const insightsThumbnailRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/posts/{statsId}/thumbnail',
  summary: 'L’anteprima di un post di un account del cliente (WebP, 256 px)',
  request: { params: PostStatsParams },
  download: { contentType: 'image/webp' },
  response: FileResponse,
  auth: 'session',
  scope: 'organization',
})

export const PostInsightsTarget = z.object({
  /** the row of the statistics, for «Aggiorna» */
  id: Id,
  accountId: Id,
  platform: Platform,
  kind: MediaKind,
  readAt: Timestamp.nullable(),
  refreshAfter: Timestamp.nullable(),
  /** taken off the platform: the numbers stay as they were read the last time */
  removed: z.boolean(),
  numbers: PostNumbers,
})
export type PostInsightsTarget = z.infer<typeof PostInsightsTarget>

export const postInsightsRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/insights',
  summary: 'Le statistiche di un post, per ogni destinazione pubblicata',
  request: { params: z.strictObject({ org: OrgSlug, id: Id, postId: Id }) },
  response: z.object({ items: z.array(PostInsightsTarget) }),
  auth: 'session',
  scope: 'organization',
})

export const INSIGHTS_SECTION_KEYS = [
  'numbers',
  'followers',
  'views',
  'interactions',
  'types',
  'best',
] as const
const Section = z.enum(INSIGHTS_SECTION_KEYS)

const ReportChoices = z.object({
  accounts: z.array(Id),
  sections: z.array(Section),
  note: z.string(),
})
const LinkChoices = z.object({
  enabled: z.boolean(),
  accounts: z.array(Id),
  sections: z.array(Section),
})

export const InsightsSettings = z.object({
  report: ReportChoices,
  link: LinkChoices,
  /** what the person may change: the report (Manager, Publisher), the link (Manager) */
  can: z.object({ report: z.boolean(), link: z.boolean() }),
})
export type InsightsSettings = z.infer<typeof InsightsSettings>

export const insightsSettingsRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/settings',
  summary:
    'Le scelte dell’ultimo report del cliente (profili, sezioni, commento) e delle statistiche nel suo link',
  request: { params: WorkspaceParams },
  response: InsightsSettings,
  auth: 'session',
  scope: 'organization',
})

export const saveInsightsSettingsRoute = defineContract({
  method: 'PUT',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/settings',
  summary:
    'Salva le scelte del report del cliente e il commento dell’agenzia (Manager e Publisher); il link del cliente non cambia',
  request: {
    params: WorkspaceParams,
    body: z.strictObject({
      accounts: z.array(Id).max(50),
      sections: z.array(Section).max(INSIGHTS_SECTION_KEYS.length),
      note: z.string().max(2000),
    }),
  },
  response: ReportChoices,
  auth: 'session',
  scope: 'organization',
})

export const saveInsightsLinkRoute = defineContract({
  method: 'PUT',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/link',
  summary:
    'Statistiche nel link del cliente: accese o spente, con i profili e le sezioni da mostrare (chi gestisce i link)',
  request: {
    params: WorkspaceParams,
    body: z.strictObject({
      enabled: z.boolean(),
      accounts: z.array(Id).max(50),
      sections: z.array(Section).max(INSIGHTS_SECTION_KEYS.length),
    }),
  },
  response: LinkChoices,
  auth: 'session',
  scope: 'organization',
})

export const insightsCsvRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/workspaces/{id}/insights/export.csv',
  summary:
    'I numeri del cliente giorno per giorno in CSV: un giorno e un profilo per riga, una colonna per numero',
  request: {
    params: WorkspaceParams,
    query: z.strictObject(InsightsQuery),
  },
  download: { contentType: 'text/csv; charset=utf-8' },
  response: FileResponse,
  auth: 'session',
  scope: 'organization',
})

export const insightsRoutes = [
  clientInsightsRoute,
  clientInsightsRefreshRoute,
  insightsPostRefreshRoute,
  insightsThumbnailRoute,
  postInsightsRoute,
  insightsSettingsRoute,
  saveInsightsSettingsRoute,
  saveInsightsLinkRoute,
  insightsCsvRoute,
]
