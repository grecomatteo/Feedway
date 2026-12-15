import {
  dailyNumber,
  eachDay,
  periodReach,
  type DailyNumber,
  type InsightsPlatform,
  type OrgActor,
} from '@app/domain'
import {
  openInsights,
  periodSpan,
  type InsightsPeriodInput,
  type InsightsReadDeps,
} from './read.js'

// The numbers giorno per giorno in CSV (plan 12b, scelta 1): one row per day and account, one
// column per number, Italian names, `;` between cells as the Italian spreadsheets read it. A
// text cell that a spreadsheet would run as a formula is neutralised; numbers stay numbers.

const COLUMNS: { title: string; key: DailyNumber | 'followers' | 'reach' }[] = [
  { title: 'Follower', key: 'followers' },
  { title: 'Visualizzazioni', key: 'views' },
  { title: 'Copertura del giorno', key: 'reach' },
  { title: 'Interazioni', key: 'interactions' },
  { title: 'Mi piace', key: 'likes' },
  { title: 'Commenti', key: 'comments' },
  { title: 'Condivisioni', key: 'shares' },
  { title: 'Salvataggi', key: 'saves' },
  { title: 'Visite al profilo', key: 'profileVisits' },
  { title: 'Tocchi sui contatti', key: 'contactTaps' },
]

/** A text cell: quoted, and with `'` in front when a spreadsheet would read it as a formula. */
export function csvText(value: string): string {
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

/** A number cell: as it is, negative ones included; nothing when Meta did not give it. */
export const csvNumber = (value: number | null): string =>
  value === null || !Number.isFinite(value) ? '' : String(value)

export async function exportInsightsCsv(
  deps: InsightsReadDeps,
  actor: OrgActor,
  input: { workspaceId: string; period: InsightsPeriodInput; accountIds?: readonly string[] },
): Promise<{ csv: string; fileName: string; accountIds: string[] }> {
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const scope = await openInsights(tx, actor, input.workspaceId, now)
      const span = periodSpan(input.period, scope.today)
      const accounts = scope.accounts.filter(
        (a) => input.accountIds === undefined || input.accountIds.includes(a.id),
      )
      const rows = await tx.insights.days(
        scope.organizationId,
        accounts.map((a) => a.id),
        span.from,
        span.to,
      )
      const byKey = new Map(rows.map((r) => [`${r.accountId}|${r.day}`, r]))
      const lines = [
        ['Giorno', 'Profilo', 'Piattaforma', ...COLUMNS.map((c) => c.title)].map(csvText).join(';'),
      ]
      for (const day of eachDay(span))
        for (const a of accounts) {
          const platform: InsightsPlatform = a.platform === 'facebook' ? 'facebook' : 'instagram'
          const row = byKey.get(`${a.id}|${day}`)
          // the username without «@», which a spreadsheet reads as a formula: no apostrophe
          // in front then (review of the 0.19.0, 2.3.2)
          const name = platform === 'instagram' && a.username ? a.username : a.name
          const values = COLUMNS.map((c) => {
            if (!row) return ''
            if (c.key === 'followers') return csvNumber(row.followers)
            if (c.key === 'reach') return csvNumber(periodReach(platform, row.metrics))
            return csvNumber(dailyNumber(platform, c.key, row.metrics))
          })
          lines.push(
            [
              csvText(day),
              csvText(name),
              csvText(platform === 'instagram' ? 'Instagram' : 'Facebook'),
              ...values,
            ].join(';'),
          )
        }
      const slug = scope.workspaceName
        .normalize('NFKD')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 60)
      // the BOM: the spreadsheets of Windows read the accents right
      return {
        csv: `﻿${lines.join('\r\n')}\r\n`,
        fileName: `Statistiche-${slug || 'cliente'}-${span.from}-${span.to}.csv`,
        accountIds: accounts.map((a) => a.id),
      }
    },
  )
}
