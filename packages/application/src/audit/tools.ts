import { z } from 'zod'
import { defineMcpTool } from '../mcp-tool.js'
import { idInput, localDateInput, momentOf, momentSchema, PERSON_TEXT_NOTE } from '../mcp-output.js'
import { AUDIT_ACTIONS, AUDIT_SOURCES } from '../ports/audit-log.js'
import { DomainError, addDays, isLocalDate, zonedToInstant } from '@app/domain'
import { listAuditLog, MAX_AUDIT_PAGE } from './list-audit-log.js'

// The activity log for an agent (spec agenti e MCP §6.7): only who reads it in the panel (Owner
// and Admin all of it, a Manager their clients'), with the same filters.

function validDate(date: string, field: string): string {
  if (!isLocalDate(date)) throw new DomainError('VALIDATION', 'Data non valida', { field })
  return date
}

const dayStart = (date: string, timeZone: string) => zonedToInstant(date, '00:00', timeZone).instant

export const getActivityTool = defineMcpTool({
  name: 'get_activity',
  title: 'Registro attività',
  description: [
    'Il registro attività dell’agenzia, dal più recente: chi ha fatto cosa e quando (anche',
    '«con Claude» quando è stato un agente). Si può filtrare per cliente, per azione',
    '(per esempio post.scheduled) e per giorni. Serve il permesso di vedere il registro nel',
    'pannello: Owner e Admin lo vedono tutto, un Manager solo per i suoi clienti (passa clientId).',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente').optional(),
    action: z.enum(AUDIT_ACTIONS).optional(),
    fromDate: localDateInput().optional(),
    toDate: localDateInput().optional().describe('L’ultimo giorno compreso, AAAA-MM-GG.'),
    cursor: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(MAX_AUDIT_PAGE).optional(),
  }),
  output: z.strictObject({
    entries: z.array(
      z.strictObject({
        at: momentSchema,
        by: z.string().describe(PERSON_TEXT_NOTE),
        action: z.string(),
        source: z.enum(AUDIT_SOURCES),
        clientId: z.string().nullable(),
        entity: z.string().nullable(),
        entityId: z.string().nullable(),
        data: z.record(z.string(), z.unknown()).describe(PERSON_TEXT_NOTE),
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
  async run({ call, services }, input) {
    const tz = call.organization.timeZone
    const page = await listAuditLog(services, call.actor, {
      ...(input.clientId === undefined ? {} : { workspaceId: input.clientId }),
      ...(input.action === undefined ? {} : { action: input.action }),
      ...(input.fromDate === undefined
        ? {}
        : { from: dayStart(validDate(input.fromDate, 'fromDate'), tz) }),
      ...(input.toDate === undefined
        ? {}
        : { to: dayStart(addDays(validDate(input.toDate, 'toDate'), 1), tz) }),
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      limit: input.limit ?? 30,
    })
    return {
      entries: page.items.map((e) => ({
        at: momentOf(e.createdAt, tz),
        by: e.authorName,
        action: e.action,
        source: e.source,
        clientId: e.workspaceId,
        entity: e.entity,
        entityId: e.entityId,
        data: e.data,
      })),
      nextCursor: page.nextCursor,
    }
  },
})
