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
import { activeGrantScopes } from './grant.js'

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

/** The posts agents scheduled today in the agency, from the log. */
const doneToday = (
  tx: Tx,
  organization: { id: string; settings: Record<string, unknown> },
  now: Date,
) =>
  tx.audit.countByAgents({
    organizationId: organization.id,
    actions: AGENT_SCHEDULE_ACTIONS,
    ...dayOf(now, storedTimeZone(organization.settings)),
  })

const limitReached = (used: number, limit: number, adding: number) =>
  new DomainError(
    'LIMIT_REACHED',
    `Oggi gli agenti hanno già programmato ${String(used)} post su ${String(limit)}, il massimo scelto dall’Owner: ${adding > 1 ? `questi ${String(adding)} post` : 'questo post'} si programma${adding > 1 ? 'no' : ''} dal pannello.`,
    { limit, used },
  )

/**
 * How many more posts agents may schedule today in the agency, and the limit. The rows of an
 * agent's import still on their way count as scheduled: the worker writes the log row by row,
 * after the confirmation.
 */
export async function agentPostRoom(
  tx: Tx,
  organization: { id: string; settings: Record<string, unknown> },
  now: Date,
): Promise<{ limit: number; used: number; left: number }> {
  const { dailyPostLimit: limit } = storedAgentSettings(organization.settings)
  const used =
    (await doneToday(tx, organization, now)) + (await tx.bulkImports.agentRowsToDo(organization.id))
  return { limit, used, left: Math.max(0, limit - used) }
}

/**
 * Refuses when `adding` posts would go past the Owner's limit for today: the early answer of a
 * tool, under the agency's scheduling lock so two confirmations count one after the other.
 */
export async function assertAgentPostRoom(
  tx: Tx,
  organization: { id: string; settings: Record<string, unknown> },
  now: Date,
  adding: number,
): Promise<void> {
  await tx.posts.lockSchedule(organization.id)
  const room = await agentPostRoom(tx, organization, now)
  if (adding <= room.left) return
  throw limitReached(room.used, room.limit, adding)
}

/**
 * The limit where a post is scheduled, under the agency's scheduling lock the caller holds: an
 * agent's call (`source: 'mcp'`) or a personal token's (`'api'`, plan 10 Task M9) past it is refused, whatever the tool said before. Only the log
 * counts here: the import being run is already among the rows still to do.
 */
export async function assertAgentScheduling(
  tx: Tx,
  organization: { id: string; settings: Record<string, unknown> },
  now: Date,
  request: { source?: string | undefined } | undefined,
): Promise<void> {
  if (request?.source !== 'mcp' && request?.source !== 'api') return
  const { dailyPostLimit: limit } = storedAgentSettings(organization.settings)
  const done = await doneToday(tx, organization, now)
  if (done < limit) return
  throw limitReached(done, limit, 1)
}

/**
 * What an agent confirmed still runs only while its connection is in use and the agency keeps
 * agents on: a revoke, or agents turned off, stops the rows of an import not yet done (security
 * review of plan 10 Task M8).
 */
export async function assertAgentStillConnected(
  tx: Tx,
  organizationId: string,
  connectionId: string,
  now: Date,
): Promise<void> {
  // a personal token stands where a connection would (plan 10 Task M9)
  const active = (await activeGrantScopes(tx, organizationId, connectionId, now)) !== null
  const organization = await tx.organizations.findById(organizationId)
  if (active && organization && storedAgentSettings(organization.settings).enabled) return
  throw new DomainError('FORBIDDEN', 'Il collegamento dell’agente non è più attivo', {
    reason: 'agent_revoked',
  })
}
