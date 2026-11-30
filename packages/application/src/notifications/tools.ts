import { LEVELS } from '@app/domain'
import { z } from 'zod'
import { defineMcpTool, type McpServices } from '../mcp-tool.js'
import { idInput, momentOf, momentSchema, PERSON_TEXT_NOTE } from '../mcp-output.js'
import {
  CENTRE_PAGE_MAX,
  listMyNotifications,
  markAgencyNotificationsRead,
  type CentreDeps,
} from './centre.js'

// The person's notifications for an agent (spec agenti e MCP §6.2): those of the agency the
// connection works in, worded as the panel words them; never another agency's.

function centreDeps(services: McpServices): CentreDeps {
  return {
    uow: services.uow,
    clock: services.clock,
    t: services.translate,
    panelUrl: services.panelUrl,
    defaultTimezone: services.defaultTimezone,
    kinds: services.notificationKinds,
  }
}

export const listNotificationsTool = defineMcpTool({
  name: 'list_notifications',
  title: 'Notifiche',
  description: [
    'Le notifiche della persona per questa agenzia, dalla più recente: post usciti o non usciti,',
    'account da ricollegare, file non riusciti, piano da preparare. Di base solo quelle non',
    'lette; con unreadOnly false anche le altre. Per segnarle lette usa mark_notifications_read.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    unreadOnly: z.boolean().optional(),
    cursor: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(CENTRE_PAGE_MAX).optional(),
  }),
  output: z.strictObject({
    notifications: z.array(
      z.strictObject({
        notificationId: z.string(),
        at: momentSchema,
        level: z.enum(LEVELS),
        kind: z.string(),
        read: z.boolean(),
        title: z.string().describe(PERSON_TEXT_NOTE),
        detail: z.string().nullable().describe(PERSON_TEXT_NOTE),
        clientId: z.string().nullable(),
        panelUrl: z.string().nullable(),
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
  async run({ call, services }, input) {
    const tz = call.organization.timeZone
    const page = await listMyNotifications(centreDeps(services), call.person.id, {
      organizationId: call.organization.id,
      unreadOnly: input.unreadOnly ?? true,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      limit: input.limit ?? 20,
    })
    const base = services.panelUrl
    return {
      notifications: page.items
        // a row of the platform never answers an agent of an agency
        .filter((n) => n.organization?.id === call.organization.id)
        .map((n) => ({
          notificationId: n.id,
          at: momentOf(n.createdAt, tz),
          level: n.level,
          kind: n.kind,
          read: n.readAt !== null,
          title: n.title,
          detail: n.detail,
          clientId: n.workspaceId,
          panelUrl: n.link === null ? null : new URL(n.link.path, base).toString(),
        })),
      nextCursor: page.nextCursor,
    }
  },
})

export const markNotificationsReadTool = defineMcpTool({
  name: 'mark_notifications_read',
  title: 'Segna le notifiche come lette',
  description: [
    'Segna come lette le notifiche indicate (notificationIds da list_notifications) oppure tutte',
    'quelle di questa agenzia con all true. Restituisce quante sono cambiate.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: true },
  input: z.strictObject({
    notificationIds: z.array(idInput('della notifica')).max(CENTRE_PAGE_MAX).optional(),
    all: z.boolean().optional(),
  }),
  output: z.strictObject({ marked: z.number() }),
  async run({ call, services }, input) {
    const ids = input.all === true ? 'all' : (input.notificationIds ?? [])
    const marked = await markAgencyNotificationsRead(services, {
      userId: call.person.id,
      organizationId: call.organization.id,
      ids,
    })
    return { marked }
  },
})
