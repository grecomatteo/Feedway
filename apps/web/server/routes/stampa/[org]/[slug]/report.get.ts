import {
  fillPeriodTotals,
  getInsightsReport,
  periodSpan,
  type InsightsPeriodInput,
} from '@app/application'
import { INSIGHTS_VIEW_PERIODS, isLocalDate, previousPeriod } from '@app/domain'

// The report of the client's statistics (plan 12b, Task S4): `?da=AAAA-MM-GG&a=AAAA-MM-GG` (or
// `?periodo=last_28`), `account=` and `sezioni=` as lists with commas; without them, the last
// report's choices. Who sees the client's statistics prints it; anyone else gets the 404.
const list = (value: unknown) =>
  typeof value === 'string'
    ? value
        .split(',')
        .filter((v) => v !== '')
        .slice(0, 50)
    : undefined

export default defineEventHandler(async (event) => {
  const actor = await readPrint(() => requireOrgActor(event))
  const org = getRouterParam(event, 'org', { decode: true }) ?? ''
  const slug = getRouterParam(event, 'slug', { decode: true }) ?? ''
  const query = getQuery(event)
  const from = query['da']
  const to = query['a']
  const kind = query['periodo']
  let period: InsightsPeriodInput
  if (isLocalDate(from) && isLocalDate(to)) period = { kind: 'custom', from, to }
  else if (
    typeof kind === 'string' &&
    (INSIGHTS_VIEW_PERIODS as readonly string[]).includes(kind) &&
    kind !== 'custom'
  )
    period = { kind: kind as Exclude<InsightsPeriodInput['kind'], 'custom'> }
  else if (from === undefined && to === undefined && kind === undefined)
    period = { kind: 'last_28' }
  else throw createError({ statusCode: 404 })
  const accountIds = list(query['account'])
  const sections = list(query['sezioni'])
  const deps = insightsDeps()
  const input = {
    workspaceSlug: slug,
    period,
    ...(accountIds ? { accountIds } : {}),
    ...(sections ? { sections } : {}),
  }
  let report = await readPrint(() => getInsightsReport(deps, actor, input))
  // the reach of a period Feedway lacks, asked once (scelta 12), then read again
  if (
    report.data.accounts.some((a) => a.status === 'ok' && a.summary.numbers.reach.value === null)
  ) {
    const span = periodSpan(period, report.data.today)
    const saved = await fillPeriodTotals(deps, actor, {
      workspaceId: report.workspaceId,
      spans: [span, previousPeriod(span)],
      accountIds: report.data.accounts.map((a) => a.id),
    })
    if (saved > 0) report = await readPrint(() => getInsightsReport(deps, actor, input))
  }
  const base = `/api/v1/orgs/${encodeURIComponent(org)}`
  const workspace = `${base}/workspaces/${encodeURIComponent(report.workspaceId)}`
  return sendPrintPage(
    event,
    renderInsightsReport(report, {
      mark: '/brand/feedway-horizontal-carbone.svg',
      agencyLogo: report.logos.agency ? `${base}/logo/256` : null,
      clientLogo:
        report.clientLogoAccountId === null
          ? null
          : `${base}/accounts/${encodeURIComponent(report.clientLogoAccountId)}/avatar/256`,
      thumb: (id) => `${workspace}/insights/posts/${encodeURIComponent(id)}/thumbnail`,
    }),
  )
})
