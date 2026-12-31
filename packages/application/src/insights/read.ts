import {
  DomainError,
  INSIGHTS_REFRESH_EVERY_MINUTES,
  can,
  customRangeProblem,
  dayBounds,
  isModuleEnabled,
  localDateOf,
  postNumbers,
  previousPeriod,
  resolvePeriod,
  storedTimeZone,
  summarizeAccount,
  summarizeAll,
  topPosts,
  type AccountSummary,
  type AllSummary,
  type DaySpan,
  type InsightsPlatform,
  type InsightsViewPeriod,
  type OrgActor,
  type Permission,
  type PostNumber,
  type TopPostsOrder,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { SocialAccountRecord } from '../ports/accounts.js'
import type { Clock } from '../ports/clock.js'
import type { AccountPeriodRecord, PostStatsRecord } from '../ports/insights.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { currentActor, workspaceNotFound } from '../workspaces/index.js'
import { HISTORY_REFUSED } from './account.js'
import { hasTotals } from './totals.js'

// The statistics of a client, of a post, for the page, the report and the export (plan 12b,
// Task S3). Everything is read from what Feedway keeps: no call to Meta here (the totals of a
// period Feedway lacks are asked by `fillPeriodTotals`, before). Who sees the client sees its
// statistics (`insights.read`, scelta 4); the module off, or a client not seen, is «not found».

export interface InsightsReadDeps {
  uow: UnitOfWork
  clock: Clock
}

/** The client's accounts the statistics show: assigned to it and active. */
export interface InsightsClientScope {
  organizationId: string
  workspaceId: string
  workspaceName: string
  timeZone: string
  today: string
  accounts: SocialAccountRecord[]
}

const FORBIDDEN: Partial<Record<Permission, string>> = {
  'insights.report.manage': 'Le scelte del report le cambia chi può programmare i post del cliente',
  'share_link.manage': 'Le statistiche nel link le decide chi gestisce i link del cliente',
}

/** The client of the request, for who sees its statistics, with its accounts. */
export async function openInsights(
  tx: Tx,
  actor: OrgActor,
  workspaceId: string,
  now: Date,
  need: Permission = 'insights.read',
): Promise<InsightsClientScope & { current: OrgActor }> {
  if (!isUuid(workspaceId)) throw workspaceNotFound()
  const { organizationId } = actor
  const organization = await tx.organizations.findById(organizationId)
  if (!organization || !isModuleEnabled(organization.settings, 'insights'))
    throw workspaceNotFound()
  const current = await currentActor(tx, actor)
  const workspace = await tx.workspaces.findVisibleById(current, workspaceId)
  const resource = { organizationId, workspaceId }
  if (!workspace || !can(current, 'insights.read', resource)) throw workspaceNotFound()
  if (!can(current, need, resource))
    throw new DomainError('FORBIDDEN', FORBIDDEN[need] ?? 'Non puoi farlo in questo cliente')
  const timeZone = storedTimeZone(organization.settings)
  const accounts = (
    await tx.accounts.list(organizationId, { workspaceIds: [workspace.id] })
  ).filter((a) => a.active)
  return {
    current,
    organizationId,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    timeZone,
    today: localDateOf(now, timeZone),
    accounts,
  }
}

export type InsightsPeriodInput =
  { kind: Exclude<InsightsViewPeriod, 'custom'> } | { kind: 'custom'; from: string; to: string }

const PERIOD_PROBLEM: Record<NonNullable<ReturnType<typeof customRangeProblem>>, string> = {
  invalid: 'Scegli due giorni validi',
  reversed: 'Il primo giorno viene dopo l’ultimo',
  future: 'Il periodo non può finire dopo oggi',
  too_long: 'Il periodo può essere lungo al massimo due anni',
}

/** The days of the period on the agency's `today`; a «from… to…» that cannot be shown is refused. */
export function periodSpan(input: InsightsPeriodInput, today: string): DaySpan {
  if (input.kind !== 'custom') return resolvePeriod(input.kind, today)
  const problem = customRangeProblem(input, today)
  if (problem)
    throw new DomainError('VALIDATION', PERIOD_PROBLEM[problem], { reason: `period_${problem}` })
  return { from: input.from, to: input.to }
}

/** Why an account has no numbers, or `ok`. */
export type InsightsAccountStatus =
  | 'ok'
  /** nothing collected yet: the first numbers come with the next round */
  | 'arriving'
  | 'permission_missing'
  | 'rejected'
  | 'waiting'
  | 'unavailable'

const STATUS: Record<string, InsightsAccountStatus> = {
  ok: 'ok',
  permission_missing: 'permission_missing',
  rejected: 'rejected',
  waiting: 'waiting',
  rate_limited: 'waiting',
}

export interface InsightsAccountView {
  id: string
  platform: InsightsPlatform
  name: string
  username: string | null
  avatarKey: string | null
  status: InsightsAccountStatus
  /** the last time Meta's numbers of the account were read */
  readAt: string | null
  /** a round that failed after `readAt` (Meta down, a refusal), when the status does not say it */
  failedAt: string | null
  /** «Aggiorna ora» can be used again from here; null: now */
  refreshAfter: string | null
  /** under 100 followers Meta does not give the follows and unfollows */
  fewFollowers: boolean
  summary: AccountSummary
}

export interface TopPostView {
  id: string
  accountId: string
  platform: InsightsPlatform
  kind: PostStatsRecord['mediaType']
  publishedAt: string | null
  permalink: string | null
  thumbnail: boolean
  /** the first line of the caption, for a post of Feedway of this client */
  title: string | null
  /** the post of Feedway of this client, for its page */
  postId: string | null
  numbers: Partial<Record<PostNumber, number>>
}

/** An account of the client, for the choice of the profiles whatever the page shows. */
export interface InsightsProfileView {
  id: string
  platform: InsightsPlatform
  name: string
  username: string | null
  /** without Meta's permission: left out of the export */
  permissionMissing: boolean
}

export interface ClientInsightsDto {
  timeZone: string
  today: string
  period: DaySpan
  previous: DaySpan
  /** the first day Feedway kept for these accounts */
  firstDay: string | null
  /**
   * All the client's accounts, also when the page shows one (review of the 0.19.0, 2.1.6: the
   * page opened on one profile had no choice of the others and no export)
   */
  profiles: InsightsProfileView[]
  accounts: InsightsAccountView[]
  all: AllSummary
  topPosts: TopPostView[]
  /** a Page's days are Meta's (Pacific time): the page says so */
  platformDays: boolean
}

/** How many posts of a period the page reads at most (two years of a busy account). */
const POSTS_MAX = 5000
export const TOP_POSTS_MAX = 10

const MINUTE_MS = 60_000

/** Only the platforms' own pages are opened as links. */
export function safePermalink(platform: InsightsPlatform, permalink: string | null): string | null {
  if (!permalink) return null
  const hosts =
    platform === 'instagram'
      ? ['https://www.instagram.com/']
      : ['https://www.facebook.com/', 'https://facebook.com/', 'https://m.facebook.com/']
  return hosts.some((h) => permalink.startsWith(h)) ? permalink : null
}

const firstLine = (caption: string) => {
  const line =
    caption
      .split('\n')
      .find((l) => l.trim() !== '')
      ?.trim() ?? ''
  return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

const platformOf = (a: SocialAccountRecord): InsightsPlatform =>
  a.platform === 'facebook' ? 'facebook' : 'instagram'

/** The latest totals kept for exactly a span, by account. */
function totalsBySpan(rows: readonly AccountPeriodRecord[], span: DaySpan) {
  const out = new Map<string, AccountPeriodRecord>()
  // Meta's totals first: an empty row is a failed attempt (totals.ts), never over a round's
  const ordered = [...rows].sort((a, b) => Number(hasTotals(b)) - Number(hasTotals(a)))
  for (const r of ordered)
    if (r.fromDay === span.from && r.toDay === span.to && !out.has(r.accountId))
      out.set(r.accountId, r)
  return out
}

/**
 * The numbers of the client's accounts (all, or `accountIds` among them) in a period, read in
 * the transaction given: the page, the report, the CSV and the client's link use it.
 */
export async function readClientInsights(
  tx: Tx,
  scope: InsightsClientScope,
  input: { span: DaySpan; accountIds?: readonly string[]; order?: TopPostsOrder },
  now: Date,
): Promise<ClientInsightsDto> {
  const { organizationId, timeZone } = scope
  const chosen =
    input.accountIds === undefined
      ? scope.accounts
      : scope.accounts.filter((a) => input.accountIds?.includes(a.id))
  const ids = chosen.map((a) => a.id)
  const span = input.span
  const previous = previousPeriod(span)
  const days = await tx.insights.days(organizationId, ids, previous.from, span.to)
  const totals = await tx.insights.periodTotals(organizationId, ids, [
    { fromDay: span.from, toDay: span.to },
    { fromDay: previous.from, toDay: previous.to },
  ])
  const bounds = dayBounds(previous.from, span.to, timeZone)
  const posts = await tx.insights.postsPublished(
    organizationId,
    ids,
    bounds.start,
    bounds.end,
    POSTS_MAX,
  )
  const states = await tx.insights.states(
    organizationId,
    scope.accounts.map((a) => a.id),
  )
  const firstDays = await tx.insights.firstDays(organizationId, ids)
  const firstDay = [...firstDays.values()].sort()[0] ?? null
  const nowTotals = totalsBySpan(totals, span)
  const beforeTotals = totalsBySpan(totals, previous)
  const dayOf = (d: Date) => localDateOf(d, timeZone)
  const inSpan = (s: DaySpan) => (p: PostStatsRecord) => {
    if (p.publishedAt === null) return false
    const d = dayOf(p.publishedAt)
    return d >= s.from && d <= s.to
  }
  const periodPosts = posts.filter(inSpan(span))

  const accounts = chosen.map((a): InsightsAccountView => {
    const platform = platformOf(a)
    const own = (p: { accountId?: string; socialAccountId?: string }) =>
      (p.accountId ?? p.socialAccountId) === a.id
    const accountDays = days.filter(own)
    const toStored = (p: PostStatsRecord) => ({ ...p, accountId: p.socialAccountId })
    const summary = summarizeAccount({
      platform,
      span,
      previousSpan: previous,
      days: accountDays,
      firstDay: firstDays.get(a.id) ?? null,
      totals: nowTotals.get(a.id)?.metrics ?? null,
      previousTotals: beforeTotals.get(a.id)?.metrics ?? null,
      posts: periodPosts.filter(own).map(toStored),
      previousPosts: posts.filter(own).filter(inSpan(previous)).map(toStored),
    })
    const state = states.get(a.id)
    const readAt = accountDays.reduce<Date | null>(
      (latest, d) => (latest === null || d.fetchedAt > latest ? d.fetchedAt : latest),
      null,
    )
    const refreshAfter =
      state?.refreshedAt &&
      state.refreshedAt.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS > now.getTime()
        ? new Date(state.refreshedAt.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS)
        : null
    // a round whose history only was refused read the numbers: a good one
    const good = state?.lastStatus === 'ok' || state?.lastStatus === HISTORY_REFUSED
    const known = good ? 'ok' : state?.lastStatus ? STATUS[state.lastStatus] : undefined
    // no day in the period after a good round is not a failed reading (review of the 0.19.0,
    // 2.1.5: «Il mese scorso» before the history said «L'ultima lettura non è riuscita»)
    const status: InsightsAccountStatus =
      known && known !== 'ok'
        ? known
        : known === 'ok' || readAt !== null
          ? 'ok'
          : state?.lastStatus
            ? 'unavailable'
            : 'arriving'
    const lastRound = state?.lastRoundAt ?? null
    const lastGood = good ? lastRound : null
    const failedAt =
      status === 'ok' && lastRound !== null && !good && (readAt === null || lastRound > readAt)
        ? lastRound
        : null
    const followers = summary.numbers.followers.value
    return {
      id: a.id,
      platform,
      name: a.name,
      username: a.username,
      avatarKey: a.avatarKey,
      status,
      // only a round that went well updates the numbers (review of the 0.19.0, point 7)
      readAt:
        (lastGood && (readAt === null || lastGood > readAt) ? lastGood : readAt)?.toISOString() ??
        null,
      failedAt: failedAt?.toISOString() ?? null,
      refreshAfter: refreshAfter?.toISOString() ?? null,
      fewFollowers: platform === 'instagram' && followers !== null && followers < 100,
      summary,
    }
  })

  const platformById = new Map(chosen.map((a) => [a.id, platformOf(a)]))
  const best = topPosts(
    periodPosts.map((p) => ({
      ...p,
      accountId: p.socialAccountId,
      platform: platformById.get(p.socialAccountId) ?? 'instagram',
    })),
    input.order ?? 'interactions',
    TOP_POSTS_MAX,
  )
  const origins = await tx.posts.originsOfTargets(
    organizationId,
    best.flatMap((p) => (p.postTargetId ? [p.postTargetId] : [])),
  )
  // a post of Feedway of another client of the same account: its caption is not this client's
  const originOf = new Map(
    origins.filter((o) => o.workspaceId === scope.workspaceId).map((o) => [o.postTargetId, o]),
  )
  return {
    timeZone,
    today: scope.today,
    period: span,
    previous,
    firstDay,
    profiles: scope.accounts.map((a) => ({
      id: a.id,
      platform: platformOf(a),
      name: a.name,
      username: a.username,
      permissionMissing: states.get(a.id)?.lastStatus === 'permission_missing',
    })),
    accounts,
    all: summarizeAll(accounts.map((a) => a.summary)),
    topPosts: best.map((p) => {
      const origin = p.postTargetId ? originOf.get(p.postTargetId) : undefined
      return {
        id: p.id,
        accountId: p.accountId,
        platform: p.platform,
        kind: p.mediaType,
        publishedAt: p.publishedAt?.toISOString() ?? null,
        permalink: safePermalink(p.platform, p.permalink),
        thumbnail: p.thumbnailKey !== null,
        title: origin ? firstLine(origin.caption) || null : null,
        postId: origin?.postId ?? null,
        numbers: postNumbers(p.platform, p.metrics),
      }
    }),
    platformDays: chosen.some((a) => a.platform === 'facebook'),
  }
}

/** The statistics of a client for the page (`GET …/insights`). */
export async function getClientInsights(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: {
    workspaceId: string
    period: InsightsPeriodInput
    accountIds?: readonly string[]
    order?: TopPostsOrder
  },
): Promise<ClientInsightsDto> {
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now)
      const span = periodSpan(input.period, scope.today)
      return readClientInsights(
        tx,
        scope,
        {
          span,
          ...(input.accountIds ? { accountIds: input.accountIds } : {}),
          ...(input.order ? { order: input.order } : {}),
        },
        now,
      )
    },
  )
}

export interface PostInsightsTargetView {
  /** the row of the statistics, for «Aggiorna» */
  id: string
  accountId: string
  platform: InsightsPlatform
  kind: PostStatsRecord['mediaType']
  readAt: string | null
  refreshAfter: string | null
  numbers: Partial<Record<PostNumber, number>>
}

/** A destination of a post of Feedway; `removed`: taken off, its numbers stay as last read. */
export interface PostDestinationInsightsView extends PostInsightsTargetView {
  removed: boolean
}

/** The statistics of a post of Feedway, by destination published (`GET …/posts/{id}/insights`). */
export async function getPostInsights(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; postId: string },
): Promise<{ items: PostDestinationInsightsView[] }> {
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now)
      const post = isUuid(input.postId)
        ? await tx.posts.find(
            { organizationId: scope.organizationId, workspaceId: scope.workspaceId },
            input.postId,
          )
        : null
      if (!post) throw new DomainError('NOT_FOUND', 'Post non trovato')
      const accounts = new Map(scope.accounts.map((a) => [a.id, a]))
      const targets = post.targets.filter((t) => accounts.has(t.accountId))
      const rows = await tx.insights.postsOfTargets(
        scope.organizationId,
        targets.map((t) => t.id),
      )
      const destinations = new Map(
        (await tx.publishing.targetsOfPost(scope.organizationId, post.id)).map((d) => [d.id, d]),
      )
      return {
        items: rows.flatMap((r) => {
          const account = accounts.get(r.socialAccountId)
          if (!account) return []
          const platform = platformOf(account)
          const destination = r.postTargetId ? destinations.get(r.postTargetId) : undefined
          const after = r.fetchedAt
            ? new Date(r.fetchedAt.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS)
            : null
          return [
            {
              id: r.id,
              accountId: r.socialAccountId,
              platform,
              kind: r.mediaType,
              readAt: r.fetchedAt?.toISOString() ?? null,
              refreshAfter: after && after > now ? after.toISOString() : null,
              // also the old post of a destination published again (or about to be)
              removed:
                destination !== undefined &&
                (destination.status === 'removed' ||
                  destination.externalPostId !== r.externalMediaId),
              numbers: postNumbers(platform, r.metrics),
            },
          ]
        }),
      }
    },
  )
}

/** One post of the client's accounts by its row of statistics: of Feedway or published elsewhere. */
export interface StatsPostView extends PostInsightsTargetView {
  publishedAt: string | null
  permalink: string | null
  /** the first line of the caption, for a post of Feedway of this client */
  title: string | null
  /** the post of Feedway of this client, for its page */
  postId: string | null
}

/** The statistics of one post of the client's accounts (MCP `get_post_insights`, Task S5). */
export async function getStatsPostInsights(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; statsId: string },
): Promise<StatsPostView> {
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now)
      const row = isUuid(input.statsId)
        ? await tx.insights.findPost(scope.organizationId, input.statsId)
        : null
      const account = row ? scope.accounts.find((a) => a.id === row.socialAccountId) : undefined
      if (!row || !account) throw new DomainError('NOT_FOUND', 'Post non trovato')
      const platform = platformOf(account)
      const origin = row.postTargetId
        ? (await tx.posts.originsOfTargets(scope.organizationId, [row.postTargetId])).find(
            (o) => o.workspaceId === scope.workspaceId,
          )
        : undefined
      const after = row.fetchedAt
        ? new Date(row.fetchedAt.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS)
        : null
      return {
        id: row.id,
        accountId: row.socialAccountId,
        platform,
        kind: row.mediaType,
        readAt: row.fetchedAt?.toISOString() ?? null,
        refreshAfter: after && after > now ? after.toISOString() : null,
        numbers: postNumbers(platform, row.metrics),
        publishedAt: row.publishedAt?.toISOString() ?? null,
        permalink: safePermalink(platform, row.permalink),
        title: origin ? firstLine(origin.caption) || null : null,
        postId: origin?.postId ?? null,
      }
    },
  )
}
