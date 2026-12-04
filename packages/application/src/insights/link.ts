import { isModuleEnabled, resolvePeriod, type AccountSummary, type DaySpan } from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { Tx } from '../ports/tx.js'
import { readClientInsights, type InsightsAccountView, type TopPostView } from './read.js'
import { effectiveSettings, type InsightsSection } from './settings.js'

// The statistics in the client's link (plan 12b, scelta 2; tavola 08): with the client's switch
// on, the accounts and sections chosen for the link, the last 28 days or the month before (each
// against the period before it),
// read from what Feedway keeps: no call to Meta starts from a link. Closed types built field by
// field: the report's note, the captions and the posts of the panel never reach the client.

/** How many best posts the link shows. */
export const LINK_TOP_POSTS = 5

export interface LinkInsightsAccount {
  id: string
  platform: InsightsAccountView['platform']
  name: string
  username: string | null
  /** without Meta's permission, or not read yet: the link says the numbers are not there */
  ready: boolean
  summary: AccountSummary
}

export interface LinkInsightsPost {
  id: string
  accountId: string
  platform: TopPostView['platform']
  kind: TopPostView['kind']
  publishedAt: string | null
  permalink: string | null
  thumbnail: boolean
  interactions: number | null
  views: number | null
}

/** The two periods of the link (plan 12b S4): the last 28 days, or the month before. */
export const LINK_INSIGHTS_PERIODS = ['last_28', 'last_month'] as const
export type LinkInsightsPeriod = (typeof LINK_INSIGHTS_PERIODS)[number]

export interface LinkInsights {
  /** which of the two the page shows */
  kind: LinkInsightsPeriod
  timeZone: string
  period: DaySpan
  previous: DaySpan
  sections: InsightsSection[]
  accounts: LinkInsightsAccount[]
  topPosts: LinkInsightsPost[]
  /** a Page's days are Meta's (Pacific time) */
  platformDays: boolean
}

interface LinkScope {
  organizationId: string
  workspaceId: string
  workspaceName: string
  organizationSettings: Record<string, unknown>
  timeZone: string
  today: string
}

/** The accounts of the client the link may show, with the link's sections; null: switched off. */
async function linkChoice(tx: Tx, scope: LinkScope) {
  if (!isModuleEnabled(scope.organizationSettings, 'insights')) return null
  const accounts = (
    await tx.accounts.list(scope.organizationId, { workspaceIds: [scope.workspaceId] })
  ).filter((a) => a.active)
  const record = await tx.insights.reportSettings(scope.organizationId, scope.workspaceId)
  const { link } = effectiveSettings(
    record,
    accounts.map((a) => a.id),
  )
  if (!link.enabled || link.accounts.length === 0 || link.sections.length === 0) return null
  return {
    accounts: accounts.filter((a) => link.accounts.includes(a.id)),
    sections: link.sections,
  }
}

/** The statistics of an active link's page; null when the client's switch is off. */
export async function readLinkInsights(
  tx: Tx,
  scope: LinkScope,
  now: Date,
  kind: LinkInsightsPeriod = 'last_28',
): Promise<LinkInsights | null> {
  const choice = await linkChoice(tx, scope)
  if (!choice) return null
  const span = resolvePeriod(kind, scope.today)
  const read = await readClientInsights(
    tx,
    {
      organizationId: scope.organizationId,
      workspaceId: scope.workspaceId,
      workspaceName: scope.workspaceName,
      timeZone: scope.timeZone,
      today: scope.today,
      accounts: choice.accounts,
    },
    { span },
    now,
  )
  return {
    kind,
    timeZone: read.timeZone,
    period: read.period,
    previous: read.previous,
    sections: [...choice.sections],
    accounts: read.accounts.map((a) => ({
      id: a.id,
      platform: a.platform,
      name: a.name,
      username: a.username,
      ready: a.status !== 'permission_missing' && a.status !== 'arriving',
      summary: a.summary,
    })),
    topPosts: read.topPosts.slice(0, LINK_TOP_POSTS).map((p) => ({
      id: p.id,
      accountId: p.accountId,
      platform: p.platform,
      kind: p.kind,
      publishedAt: p.publishedAt,
      permalink: p.permalink,
      thumbnail: p.thumbnail,
      interactions: p.numbers.interactions ?? null,
      views: p.numbers.views ?? null,
    })),
    platformDays: read.platformDays,
  }
}

/**
 * Where the thumbnail of a best post in the link is kept: only of an account the link shows,
 * with the switch on and the best posts among its sections, checked at every request.
 */
export async function linkInsightsThumbnailKey(
  tx: Tx,
  scope: LinkScope,
  statsId: string,
): Promise<string | null> {
  if (!isUuid(statsId)) return null
  const choice = await linkChoice(tx, scope)
  if (!choice?.sections.includes('best')) return null
  const row = await tx.insights.findPost(scope.organizationId, statsId)
  if (!row?.thumbnailKey || !choice.accounts.some((a) => a.id === row.socialAccountId)) return null
  return row.thumbnailKey
}
