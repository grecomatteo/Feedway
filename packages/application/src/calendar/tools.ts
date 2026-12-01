import {
  CALENDAR_SHOW,
  PLATFORMS,
  POST_TYPES,
  PUBLISHING_POST_STATUSES,
  addDays,
  localDateOf,
  zonedToInstant,
} from '@app/domain'
import { z } from 'zod'
import { defineMcpTool, type AgentCall, type McpServices } from '../mcp-tool.js'
import {
  idInput,
  localDateInput,
  momentOf,
  momentOrNull,
  momentSchema,
  panelLink,
  personText,
} from '../mcp-output.js'
import { listAgenda, listAgendaIssues, listDraftsToFinish } from '../posts/index.js'
import { viewThumbnails } from '../media/index.js'
import { listWorkspaces } from '../workspaces/index.js'
import { getCalendar, type CalendarDto } from './read.js'

// The calendar and «Oggi» for an agent (spec agenti e MCP §6.2): «cosa esce domani?», «cosa c'è
// da preparare?». The same reads as the panel's, in the agency's zone, cut to what a chat reads.

/** Posts and plan entries one answer carries: a shorter period gives the rest. */
export const CALENDAR_TOOL_MAX = 150
/** Thumbnails of the calendar's preview, in the order of the posts, while they fit. */
const CALENDAR_VIEW_THUMBNAIL_BUDGET = 384 * 1024

const postSchema = z.strictObject({
  postId: z.string(),
  clientId: z.string(),
  status: z.enum(PUBLISHING_POST_STATUSES),
  version: z.number(),
  type: z.enum(POST_TYPES),
  when: momentSchema.nullable(),
  panelUrl: z.string(),
  caption: personText(),
  accounts: z.array(z.strictObject({ accountId: z.string(), platform: z.enum(PLATFORMS) })),
  fromPlan: z.boolean(),
})

const todayPostSchema = postSchema
  .omit({ version: true, fromPlan: true, accounts: true, when: true })
  .extend({ when: momentSchema, platforms: z.array(z.enum(PLATFORMS)) })

const planEntrySchema = z.strictObject({
  planItemId: z.string(),
  clientId: z.string(),
  localDate: z.string(),
  localTime: z.string().nullable(),
  title: personText(),
  /** to_prepare, due_soon, late */
  state: z.string().nullable(),
  type: z.string().nullable(),
})

/** The slugs of the clients the person sees: the panel's links are made of them. */
async function slugsOf(services: McpServices, call: AgentCall) {
  return new Map((await listWorkspaces(services, call.actor)).map((w) => [w.id, w.slug]))
}

function calendarOut(
  services: McpServices,
  call: AgentCall,
  slugs: ReadonlyMap<string, string>,
  read: CalendarDto,
) {
  const tz = call.organization.timeZone
  const posts = read.posts.slice(0, CALENDAR_TOOL_MAX).map((p) => ({
    postId: p.id,
    clientId: p.workspaceId,
    status: p.status,
    version: p.version,
    type: p.type,
    when: momentOrNull(p.scheduledAt, tz),
    panelUrl: panelLink(services, call, `spazi/${slugs.get(p.workspaceId) ?? ''}/post/${p.id}`),
    caption: p.text,
    accounts: p.accounts.map((a) => ({ accountId: a.id, platform: a.platform })),
    fromPlan: p.marks.includes('plan'),
  }))
  const plan = read.entries
    .filter((e) => e.source === 'plan')
    .slice(0, CALENDAR_TOOL_MAX)
    .map((e) => ({
      planItemId: e.id,
      clientId: e.workspaceId,
      localDate: e.localDate,
      localTime: e.localTime,
      title: e.title,
      state: typeof e.data['state'] === 'string' ? e.data['state'] : null,
      type: typeof e.data['type'] === 'string' ? e.data['type'] : null,
    }))
  return {
    posts,
    plan,
    truncated:
      read.truncated ||
      read.posts.length > CALENDAR_TOOL_MAX ||
      read.entries.length > CALENDAR_TOOL_MAX,
  }
}

const deps = (services: McpServices) => ({
  uow: services.uow,
  clock: services.clock,
  modules: services.calendarModules,
})

export const getCalendarTool = defineMcpTool({
  name: 'get_calendar',
  title: 'Calendario',
  description: [
    'I post e le voci del piano editoriale in un periodo (al massimo 42 giorni), di tutti i',
    'clienti o di uno, come il calendario del pannello. Le date sono AAAA-MM-GG nel fuso',
    'dell’agenzia: per «domani» o «la settimana prossima» calcola le date da get_context.',
    'Si può filtrare per stato (status del pannello), tipo di post ed etichette; show sceglie se',
    'vedere i post, il piano o entrambi. Se truncated è true, chiedi un periodo più corto.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    from: localDateInput(),
    to: localDateInput().describe('L’ultimo giorno compreso, AAAA-MM-GG.'),
    clientId: idInput('del cliente').optional(),
    statuses: z.array(z.enum(PUBLISHING_POST_STATUSES)).max(10).optional(),
    types: z.array(z.enum(POST_TYPES)).max(4).optional(),
    labelIds: z.array(idInput('dell’etichetta')).max(20).optional(),
    show: z.enum(CALENDAR_SHOW).optional(),
    highlightPostId: idInput('del post da mettere in evidenza nell’anteprima del calendario')
      .optional()
      .describe(
        'Il post appena creato o spostato: l’anteprima in chat lo mette in evidenza. Non cambia la risposta.',
      ),
  }),
  output: z.strictObject({
    from: z.string(),
    to: z.string(),
    timeZone: z.string(),
    posts: z.array(postSchema),
    plan: z.array(planEntrySchema),
    truncated: z.boolean(),
  }),
  view: {
    app: 'calendar',
    async data({ call, services }, out, input) {
      const clients = (await listWorkspaces(services, call.actor)).filter(
        (w) => input.clientId === undefined || w.id === input.clientId,
      )
      // the first file of each post, read again: the answer carries none
      const read = await getCalendar(deps(services), call.actor, {
        from: out.from,
        to: out.to,
        ...(input.clientId === undefined ? {} : { workspaceId: input.clientId }),
      })
      const shown = new Set(out.posts.map((p) => p.postId))
      const thumbnails: Record<string, string> = {}
      let budget = CALENDAR_VIEW_THUMBNAIL_BUDGET
      for (const client of clients) {
        const posts = read.posts.filter(
          (p) => p.workspaceId === client.id && shown.has(p.id) && p.thumbnail !== null,
        )
        const files = await viewThumbnails(
          services,
          call.actor,
          client.id,
          posts.map((p) => p.thumbnail?.mediaId ?? ''),
          budget,
        )
        for (const post of posts) {
          const file = files[post.thumbnail?.mediaId ?? '']
          if (file !== undefined) {
            thumbnails[post.id] = file
            budget -= file.length
          }
        }
      }
      const one = input.clientId === undefined ? undefined : clients[0]
      return {
        clients: Object.fromEntries(clients.map((c) => [c.id, c.name])),
        client: one ? { id: one.id, name: one.name } : null,
        thumbnails,
        highlightPostId: input.highlightPostId ?? null,
        panelUrl: panelLink(
          services,
          call,
          one
            ? `spazi/${one.slug}/calendario?vista=mese&da=${out.from}`
            : `calendario?vista=mese&da=${out.from}`,
        ),
      }
    },
  },
  async run({ call, services }, input) {
    const read = await getCalendar(deps(services), call.actor, {
      from: input.from,
      to: input.to,
      ...(input.clientId === undefined ? {} : { workspaceId: input.clientId }),
      filters: {
        ...(input.statuses === undefined ? {} : { statuses: input.statuses }),
        ...(input.types === undefined ? {} : { types: input.types }),
        ...(input.labelIds === undefined ? {} : { labelIds: input.labelIds }),
        ...(input.show === undefined ? {} : { show: input.show }),
      },
    })
    const slugs = await slugsOf(services, call)
    return {
      from: read.from,
      to: read.to,
      timeZone: read.timeZone,
      ...calendarOut(services, call, slugs, read),
    }
  },
})

/** Drafts to finish «Oggi» lists; the panel shows three. */
const TODAY_DRAFTS = 10
/** Days ahead whose plan entries «Oggi» shows. */
const TODAY_PLAN_DAYS = 7

export const getTodayTool = defineMcpTool({
  name: 'get_today',
  title: 'Oggi',
  description: [
    'Il riepilogo di «Oggi» del pannello: i post che escono oggi e domani, le bozze da finire',
    '(con cosa manca), le cose da sistemare e i contenuti del piano da preparare nei prossimi 7',
    'giorni. Di tutti i clienti o di uno. È il punto di partenza per «cosa devo fare oggi?» e',
    '«cosa esce domani?».',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente').optional() }),
  output: z.strictObject({
    now: momentSchema,
    today: z.array(todayPostSchema),
    tomorrow: z.array(todayPostSchema),
    draftsToFinish: z.strictObject({
      total: z.number(),
      items: z.array(
        z.strictObject({
          postId: z.string(),
          clientId: z.string(),
          type: z.enum(POST_TYPES),
          caption: personText(),
          missing: z.array(z.enum(['media', 'text', 'accounts'])),
          updatedAt: momentSchema,
          panelUrl: z.string(),
        }),
      ),
    }),
    issues: z.strictObject({
      total: z.number(),
      posts: z.number(),
      profiles: z.number(),
      media: z.number(),
    }),
    planToPrepare: z.array(planEntrySchema),
  }),
  async run({ call, services, now }, input) {
    const tz = call.organization.timeZone
    const today = localDateOf(now, tz)
    const dayStart = (date: string) => zonedToInstant(date, '00:00', tz).instant
    const tomorrow = addDays(today, 1)
    const only = input.clientId === undefined ? {} : { workspaceId: input.clientId }
    const slugs = await slugsOf(services, call)
    const link = (clientId: string, postId: string) =>
      panelLink(services, call, `spazi/${slugs.get(clientId) ?? ''}/post/${postId}`)
    const agenda = await listAgenda(services, call.actor, {
      from: dayStart(today).toISOString(),
      to: dayStart(addDays(today, 2)).toISOString(),
      ...only,
    })
    const posts = agenda.items.map((p) => ({
      postId: p.id,
      clientId: p.workspaceId,
      status: p.status,
      type: p.type,
      when: momentOf(p.scheduledAt, tz),
      panelUrl: link(p.workspaceId, p.id),
      caption: p.text,
      platforms: p.platforms,
    }))
    const drafts = await listDraftsToFinish(services, call.actor, { limit: TODAY_DRAFTS, ...only })
    const issues = (await listAgendaIssues(services, call.actor, only)).items
    const plan = await getCalendar(deps(services), call.actor, {
      from: today,
      to: addDays(today, TODAY_PLAN_DAYS - 1),
      ...only,
      filters: { show: 'plan' },
    })
    return {
      now: momentOf(now, tz),
      today: posts.filter((p) => p.when.localDate === today),
      tomorrow: posts.filter((p) => p.when.localDate === tomorrow),
      draftsToFinish: {
        total: drafts.total,
        items: drafts.items.map((d) => ({
          postId: d.id,
          clientId: d.workspaceId,
          type: d.type,
          caption: d.text,
          missing: d.missing,
          updatedAt: momentOf(d.updatedAt, tz),
          panelUrl: link(d.workspaceId, d.id),
        })),
      },
      issues: {
        total: issues.length,
        posts: issues.filter((i) => i.kind === 'post').length,
        profiles: issues.filter((i) => i.kind === 'profile').length,
        media: issues.filter((i) => i.kind === 'media').length,
      },
      planToPrepare: calendarOut(services, call, slugs, plan).plan,
    }
  },
})

export const calendarTools = [getTodayTool, getCalendarTool]
