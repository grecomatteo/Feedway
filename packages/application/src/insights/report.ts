import { DomainError, type OrgActor, type TopPostsOrder } from '@app/domain'
import { getClientLogoAccount } from '../accounts/index.js'
import { getBranding } from '../organizations/index.js'
import { currentActor } from '../workspaces/index.js'
import {
  openInsights,
  periodSpan,
  readClientInsights,
  type ClientInsightsDto,
  type InsightsPeriodInput,
  type InsightsReadDeps,
} from './read.js'
import { effectiveSettings, INSIGHTS_SECTIONS, type InsightsSection } from './settings.js'

// The report of a client's statistics (plan 12b, Task S4): a print page of the server, as the
// calendar's (S-P4), for who sees the client's statistics. The accounts and sections come from
// the export's window; without them, from the last report's choices. The agency's note is the
// one saved for the client (scelta 5).

export interface InsightsReport {
  workspaceId: string
  clientName: string
  agencyName: string
  brand: { background: string; text: string }
  logos: { agency: boolean; client: boolean }
  /** the profile whose picture is the client's logo */
  clientLogoAccountId: string | null
  sections: InsightsSection[]
  note: string
  data: ClientInsightsDto
}

const notFound = () => new DomainError('NOT_FOUND', 'Cliente non trovato')

export async function getInsightsReport(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: {
    workspaceSlug: string
    period: InsightsPeriodInput
    accountIds?: readonly string[]
    sections?: readonly string[]
    order?: TopPostsOrder
  },
): Promise<InsightsReport> {
  const now = deps.clock.now()
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const current = await currentActor(tx, actor)
    const workspace = (await tx.workspaces.listVisible(current)).find(
      (w) => w.slug === input.workspaceSlug,
    )
    if (!workspace) throw notFound()
    const scope = await openInsights(tx, actor, workspace.id, now)
    const settings = effectiveSettings(
      await tx.insights.reportSettings(organizationId, workspace.id),
      scope.accounts.map((a) => a.id),
    )
    const accountIds = input.accountIds ?? settings.report.accounts
    const sections =
      input.sections === undefined
        ? settings.report.sections
        : INSIGHTS_SECTIONS.filter((s) => input.sections?.includes(s))
    const data = await readClientInsights(
      tx,
      scope,
      {
        span: periodSpan(input.period, scope.today),
        accountIds,
        ...(input.order ? { order: input.order } : {}),
      },
      now,
    )
    const organization = await tx.organizations.findById(organizationId)
    if (!organization) throw notFound()
    const branding = await getBranding(tx, organizationId)
    const logo = await getClientLogoAccount(tx, { organizationId, workspaceId: workspace.id })
    return {
      workspaceId: workspace.id,
      clientName: workspace.name,
      agencyName: organization.name,
      brand: { background: branding.color.background, text: branding.color.text },
      logos: { agency: branding.logoKey !== null, client: logo !== null },
      clientLogoAccountId: logo?.accountId ?? null,
      sections,
      note: settings.report.note,
      data,
    }
  })
}
