import { DomainError, INSIGHTS_REPORT_NOTE_MAX_LENGTH, can, type OrgActor } from '@app/domain'
import { auditOrigin, type RequestContext } from '../request-context.js'
import type { InsightsReportSettingsRecord } from '../ports/insights.js'
import { openInsights, type InsightsReadDeps } from './read.js'

// A client's report and link choices (plan 12b, scelte 1, 2 and 5): Feedway remembers the last
// report's accounts and sections and the agency's note (`insights.report.manage`: Manager and
// Publisher); the statistics in the client's link are a choice apart (`share_link.manage`), so an
// export never changes what the client sees. The note goes in the report only, never in a link.

export const INSIGHTS_SECTIONS = [
  'numbers',
  'followers',
  'views',
  'interactions',
  'types',
  'best',
] as const
export type InsightsSection = (typeof INSIGHTS_SECTIONS)[number]

/** The report's sections when nothing was chosen yet (tavole S0: all but «Per tipo di post»). */
export const DEFAULT_REPORT_SECTIONS: InsightsSection[] = [
  'numbers',
  'followers',
  'views',
  'interactions',
  'best',
]
/** The link's sections when nothing was chosen yet. */
export const DEFAULT_LINK_SECTIONS: InsightsSection[] = ['numbers', 'followers', 'best']

const isSection = (s: string): s is InsightsSection =>
  (INSIGHTS_SECTIONS as readonly string[]).includes(s)

export interface InsightsSettingsDto {
  report: { accounts: string[]; sections: InsightsSection[]; note: string }
  link: { enabled: boolean; accounts: string[]; sections: InsightsSection[] }
  /** what the person may change */
  can: { report: boolean; link: boolean }
}

/**
 * The choices as they apply now: only the client's accounts (an account taken away from the
 * client, or deleted, leaves the lists), and the defaults where nothing was chosen.
 */
export function effectiveSettings(
  record: InsightsReportSettingsRecord | null,
  accountIds: readonly string[],
): Omit<InsightsSettingsDto, 'can'> {
  const own = (ids: string[] | null) =>
    ids === null ? [...accountIds] : ids.filter((id) => accountIds.includes(id))
  const sections = (list: string[] | null, fallback: InsightsSection[]) =>
    list === null ? [...fallback] : INSIGHTS_SECTIONS.filter((s) => list.includes(s))
  return {
    report: {
      accounts: own(record?.reportAccounts ?? null),
      sections: sections(record?.reportSections ?? null, DEFAULT_REPORT_SECTIONS),
      note: record?.note ?? '',
    },
    link: {
      enabled: record?.shareInLink ?? false,
      accounts: own(record?.linkAccounts ?? null),
      sections: sections(record?.linkSections ?? null, DEFAULT_LINK_SECTIONS),
    },
  }
}

export async function getInsightsSettings(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string },
): Promise<InsightsSettingsDto> {
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now)
      const record = await tx.insights.reportSettings(scope.organizationId, scope.workspaceId)
      const resource = { organizationId: scope.organizationId, workspaceId: scope.workspaceId }
      return {
        ...effectiveSettings(
          record,
          scope.accounts.map((a) => a.id),
        ),
        can: {
          report: can(scope.current, 'insights.report.manage', resource),
          link: can(scope.current, 'share_link.manage', resource),
        },
      }
    },
  )
}

function checkLists(accounts: readonly string[], sections: readonly string[], known: string[]) {
  if (accounts.some((id) => !known.includes(id)))
    throw new DomainError('VALIDATION', 'Uno dei profili non è di questo cliente', {
      reason: 'insights_account_unknown',
    })
  if (sections.some((s) => !isSection(s)))
    throw new DomainError('VALIDATION', 'Sezione sconosciuta')
}

/** The report's choices and the agency's note, as the last export left them. */
export async function saveReportSettings(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; accounts: string[]; sections: string[]; note: string },
): Promise<InsightsSettingsDto['report']> {
  const now = deps.clock.now()
  const note = input.note.trim()
  if (note.length > INSIGHTS_REPORT_NOTE_MAX_LENGTH)
    throw new DomainError('VALIDATION', 'Il commento può essere lungo al massimo 1000 caratteri')
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now, 'insights.report.manage')
      const ids = scope.accounts.map((a) => a.id)
      checkLists(input.accounts, input.sections, ids)
      const saved = await tx.insights.saveReportSettings(
        scope.organizationId,
        scope.workspaceId,
        {
          reportAccounts: [...new Set(input.accounts)],
          reportSections: INSIGHTS_SECTIONS.filter((s) => input.sections.includes(s)),
          note,
        },
        actor.userId,
      )
      return effectiveSettings(saved, ids).report
    },
  )
}

/** What the client's links show of the statistics (scelta 2): off unless a manager turns it on. */
export async function saveLinkSettings(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; enabled: boolean; accounts: string[]; sections: string[] },
  request: RequestContext,
): Promise<InsightsSettingsDto['link']> {
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now, 'share_link.manage')
      const ids = scope.accounts.map((a) => a.id)
      checkLists(input.accounts, input.sections, ids)
      const accounts = [...new Set(input.accounts)]
      const sections = INSIGHTS_SECTIONS.filter((s) => input.sections.includes(s))
      const saved = await tx.insights.saveReportSettings(
        scope.organizationId,
        scope.workspaceId,
        { shareInLink: input.enabled, linkAccounts: accounts, linkSections: sections },
        actor.userId,
      )
      await tx.audit.record({
        organizationId: scope.organizationId,
        actorId: actor.userId,
        ...auditOrigin(request),
        action: 'insights.link_changed',
        entity: 'workspace',
        entityId: scope.workspaceId,
        workspaceId: scope.workspaceId,
        data: { enabled: input.enabled, accounts: accounts.length, sections },
      })
      return effectiveSettings(saved, ids).link
    },
  )
}
