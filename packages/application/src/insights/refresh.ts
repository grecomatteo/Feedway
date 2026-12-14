import {
  DomainError,
  INSIGHTS_TOTALS_MAX_DAYS,
  insightsReadAllowed,
  spanDays,
  type DaySpan,
  type OrgActor,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { Storage, StoredObject } from '../ports/storage.js'
import {
  requestAccountInsightsRefresh,
  requestPostInsightsRefresh,
  type InsightsSystemDeps,
} from './collect.js'
import { openInsights, type InsightsReadDeps } from './read.js'
import { readPeriodTotals, totalsSettled, type TotalsDeps } from './totals.js'

// «Aggiorna ora» (plan 12b, scelta 13; Matteo 4/12), the posts' thumbnails and the totals of a
// period Feedway lacks (scelta 12), for who sees the client (`insights.read`). The 5 minutes are
// kept in the database by the collection (`claimRefresh`, `fetched_at`), so they hold across the
// web processes; above 50% of Meta's usage nothing is asked (publishing first).

export type InsightsRefreshOutcome =
  | { status: 'queued'; accounts: number }
  /** used less than 5 minutes ago: again from `retryAt` */
  | { status: 'too_soon'; retryAt: Date }
  /** Meta's usage of the accounts is high: try later */
  | { status: 'busy' }

/** «Aggiorna» of a client: its accounts' numbers, read at once. */
export async function refreshClientInsights(
  deps: InsightsReadDeps & InsightsSystemDeps,
  actor: OrgActor,
  input: { workspaceId: string },
): Promise<InsightsRefreshOutcome> {
  const now = deps.clock.now()
  const { organizationId } = actor
  const allowed = await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const scope = await openInsights(tx, actor, input.workspaceId, now)
    const out: string[] = []
    for (const a of scope.accounts)
      if (insightsReadAllowed(await tx.accounts.usageReadings(organizationId, a.id), now))
        out.push(a.id)
    return { ids: out, any: scope.accounts.length > 0 }
  })
  if (allowed.any && allowed.ids.length === 0) return { status: 'busy' }
  let queued = 0
  let retryAt: Date | null = null
  for (const id of allowed.ids) {
    const r = await requestAccountInsightsRefresh(deps, { organizationId }, id)
    if (r.queued) queued++
    else if (r.retryAt && (retryAt === null || r.retryAt > retryAt)) retryAt = r.retryAt
  }
  if (queued === 0 && retryAt !== null) return { status: 'too_soon', retryAt }
  return { status: 'queued', accounts: queued }
}

const postNotFound = () => new DomainError('NOT_FOUND', 'Post non trovato')

/** The row of a post's statistics, when its account is one of the client's. */
async function openPostStats(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; statsId: string },
) {
  const now = deps.clock.now()
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const scope = await openInsights(tx, actor, input.workspaceId, now)
    const row = isUuid(input.statsId)
      ? await tx.insights.findPost(organizationId, input.statsId)
      : null
    if (!row || !scope.accounts.some((a) => a.id === row.socialAccountId)) throw postNotFound()
    const usage = await tx.accounts.usageReadings(organizationId, row.socialAccountId)
    return { row, allowed: insightsReadAllowed(usage, now) }
  })
}

/** «Aggiorna» of a post: its numbers, read at once. */
export async function refreshPostInsights(
  deps: InsightsReadDeps & InsightsSystemDeps,
  actor: OrgActor,
  input: { workspaceId: string; statsId: string },
): Promise<InsightsRefreshOutcome> {
  const { row, allowed } = await openPostStats(deps, actor, input)
  if (!allowed) return { status: 'busy' }
  const r = await requestPostInsightsRefresh(deps, { organizationId: actor.organizationId }, row.id)
  if (r.queued) return { status: 'queued', accounts: 1 }
  if (r.retryAt) return { status: 'too_soon', retryAt: r.retryAt }
  throw postNotFound()
}

/** The thumbnail of a post of the client's accounts (a WebP of 256 px Feedway keeps). */
export async function getInsightsThumbnail(
  deps: InsightsReadDeps & { storage: Storage },
  actor: OrgActor,
  input: { workspaceId: string; statsId: string },
): Promise<StoredObject | null> {
  const { row } = await openPostStats(deps, actor, input)
  if (row.thumbnailKey === null) return null
  return deps.storage.get(row.thumbnailKey)
}

/** A period's totals Feedway lacks for an account (scelta 12). */
export interface MissingTotals {
  accountId: string
  span: DaySpan
}

/**
 * The periods' totals the page or the report needs and Feedway lacks, for who sees the client:
 * only for a past period Meta takes whole, of an account already read and not refused.
 */
export async function missingPeriodTotals(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; spans: readonly DaySpan[]; accountIds?: readonly string[] },
): Promise<MissingTotals[]> {
  const now = deps.clock.now()
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const scope = await openInsights(tx, actor, input.workspaceId, now)
    const accounts = scope.accounts.filter(
      (a) => input.accountIds === undefined || input.accountIds.includes(a.id),
    )
    const ids = accounts.map((a) => a.id)
    const kept = await tx.insights.periodTotals(
      organizationId,
      ids,
      input.spans.map((s) => ({ fromDay: s.from, toDay: s.to })),
    )
    const states = await tx.insights.states(organizationId, ids)
    return accounts.flatMap((a) => {
      const status = states.get(a.id)?.lastStatus
      // an account never read, or refused, is not asked
      if (status === null || status === undefined || status === 'permission_missing') return []
      return input.spans
        .filter(
          (s) =>
            s.to < scope.today &&
            // a period Meta does not total at once is never asked: reach stays «not available»
            spanDays(s) <= INSIGHTS_TOTALS_MAX_DAYS[a.platform] &&
            !kept.some(
              (k) =>
                k.accountId === a.id &&
                k.fromDay === s.from &&
                k.toDay === s.to &&
                totalsSettled(k, now),
            ),
        )
        .map((span) => ({ accountId: a.id, span }))
    })
  })
}

/**
 * The totals of periods Feedway lacks (scelta 12: reach is never a sum of days), asked to Meta
 * when the page or the report needs them, in the web process. Answers how many totals were
 * saved: none, and the page needs no second read.
 */
export async function fillPeriodTotals(
  deps: TotalsDeps,
  actor: OrgActor,
  input: { workspaceId: string; spans: readonly DaySpan[]; accountIds?: readonly string[] },
): Promise<number> {
  const missing = await missingPeriodTotals(deps, actor, input)
  let saved = 0
  for (const accountId of new Set(missing.map((m) => m.accountId)))
    saved += await readPeriodTotals(
      deps,
      actor.organizationId,
      accountId,
      missing.filter((m) => m.accountId === accountId).map((m) => m.span),
    )
  return saved
}
