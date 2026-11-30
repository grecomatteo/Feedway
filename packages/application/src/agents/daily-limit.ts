import {
  DomainError,
  addDays,
  instantToZoned,
  storedAgentSettings,
  storedTimeZone,
  zonedToInstant,
} from '@app/domain'
import type { AuditAction } from '../ports/audit-log.js'
import type { Tx } from '../ports/tx.js'

// The Owner's limit on what agents schedule (D-132 point 7, spec agenti e MCP §8.2): at most N
// posts a day scheduled by agents in the agency, counted from the log in the agency's day. Over
// it, the person schedules from the panel; a mistake or a hidden instruction cannot flood the
// calendar.

/** What counts as a post scheduled by an agent: «Programma» and «Pubblica subito». */
export const AGENT_SCHEDULE_ACTIONS: readonly AuditAction[] = [
  'post.scheduled',
  'post.published_now',
]

/** The agency's day of `now`, in its zone: `[from, to)`. */
function dayOf(now: Date, timeZone: string) {
  const { localDate } = instantToZoned(now, timeZone)
  return {
    from: zonedToInstant(localDate, '00:00', timeZone).instant,
    to: zonedToInstant(addDays(localDate, 1), '00:00', timeZone).instant,
  }
}

/** How many more posts agents may schedule today in the agency, and the limit. */
export async function agentPostRoom(
  tx: Tx,
  organization: { id: string; settings: Record<string, unknown> },
  now: Date,
): Promise<{ limit: number; used: number; left: number }> {
  const { dailyPostLimit: limit } = storedAgentSettings(organization.settings)
  const used = await tx.audit.countByAgents({
    organizationId: organization.id,
    actions: AGENT_SCHEDULE_ACTIONS,
    ...dayOf(now, storedTimeZone(organization.settings)),
  })
  return { limit, used, left: Math.max(0, limit - used) }
}

/** Refuses when `adding` posts would go past the Owner's limit for today. */
export async function assertAgentPostRoom(
  tx: Tx,
  organization: { id: string; settings: Record<string, unknown> },
  now: Date,
  adding: number,
): Promise<void> {
  const room = await agentPostRoom(tx, organization, now)
  if (adding <= room.left) return
  throw new DomainError(
    'LIMIT_REACHED',
    `Oggi gli agenti hanno già programmato ${String(room.used)} post su ${String(room.limit)}, il massimo scelto dall’Owner: ${adding > 1 ? `questi ${String(adding)} post` : 'questo post'} si programma${adding > 1 ? 'no' : ''} dal pannello.`,
    { limit: room.limit, used: room.used },
  )
}
