import {
  ACCOUNT_HEALTHS,
  PLATFORMS,
  POST_TYPES,
  PROFILE_LINKS,
  PUBLISHING_POST_STATUSES,
  postStatusFromTargets,
  type TargetStatus,
} from '@app/domain'
import { z } from 'zod'
import { clientProfiles, listProfiles, type WorkspaceAccount } from '../accounts/index.js'
import { defineMcpTool, type AgentCall, type McpServices } from '../mcp-tool.js'
import { idInput, momentOrNull, panelLink, personText, momentSchema } from '../mcp-output.js'
import { listWorkspaces, workspaceNotFound, type WorkspaceDto } from '../workspaces/index.js'
import { listAccountGroups } from './account-groups.js'
import { listCaptionTemplates } from './caption-templates.js'
import { listLabels } from './labels.js'
import { listPosts } from './read.js'
import { listTimeSlots } from './time-slots.js'

// The clients and their accounts for an agent (spec agenti e MCP §6.1). They live with the posts
// because a client's card holds its posting settings (slots, labels, templates, groups) and its
// latest posts, and `posts` already reads `accounts` and `workspaces` (never the other way).

/** Clients one answer lists at most: an agency has tens, never more than this. */
export const CLIENTS_MAX = 200
/** Candidates `find_client` gives: more means the name asked is too vague. */
export const FIND_CLIENT_MAX = 10

const accountSchema = z.strictObject({
  id: z.string(),
  platform: z.enum(PLATFORMS),
  name: personText(),
  username: personText().nullable(),
})

const profileSchema = z.strictObject({
  accounts: z.array(accountSchema),
  /** the state of its link, as on the clients' page */
  link: z.enum(PROFILE_LINKS),
})

const clientSchema = z.strictObject({
  id: z.string(),
  name: personText(),
  archived: z.boolean(),
  /** the person's role on it */
  myRole: z.string(),
  profiles: z.array(profileSchema),
  panelUrl: z.string(),
})
type ClientOut = z.infer<typeof clientSchema>

const clientPath = (w: Pick<WorkspaceDto, 'slug'>) => `spazi/${w.slug}`

/** Every client the person sees, with the profiles (Instagram + Page) and their state. */
async function readClients(services: McpServices, call: AgentCall): Promise<ClientOut[]> {
  const [workspaces, profiles] = await Promise.all([
    listWorkspaces(services, call.actor),
    clientProfiles(services, call.actor),
  ])
  return workspaces.map((w) => ({
    id: w.id,
    name: w.name,
    archived: w.archivedAt !== null,
    myRole: w.myRole,
    profiles: (profiles.get(w.id) ?? []).map((p) => ({
      accounts: p.accounts.map((a) => ({
        id: a.id,
        platform: a.platform,
        name: a.name,
        username: a.username,
      })),
      link: p.link,
    })),
    panelUrl: panelLink(services, call, clientPath(w)),
  }))
}

/** Lowercase, without accents and punctuation: «Forno-Luce» and «forno luce» are the same. */
export function normalizeName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * How well a client answers a name the person said (0: not at all). The name, its words' starts,
 * its initials («FL» for Forno Luce) and the usernames of its accounts all count.
 */
export function clientMatchScore(
  query: string,
  client: { name: string; usernames: readonly string[] },
): number {
  const q = normalizeName(query)
  if (q === '') return 0
  const name = normalizeName(client.name)
  const words = name.split(' ').filter((w) => w !== '')
  const compactQ = q.replace(/ /g, '')
  let score = 0
  if (name === q) score = 100
  else if (name.replace(/ /g, '') === compactQ) score = 95
  else if (name.startsWith(q)) score = 85
  else if (words.length > 1 && words.map((w) => w[0]).join('') === compactQ) score = 80
  else if (q.split(' ').every((part) => words.some((w) => w.startsWith(part)))) score = 70
  else if (name.includes(q)) score = 60
  for (const username of client.usernames) {
    const u = normalizeName(username).replace(/ /g, '')
    if (u === compactQ) score = Math.max(score, 90)
    else if (u.includes(compactQ) && compactQ.length >= 3) score = Math.max(score, 55)
  }
  return score
}

export const findClientTool = defineMcpTool({
  name: 'find_client',
  title: 'Trova un cliente',
  description: [
    'Cerca un cliente dell’agenzia dal nome detto dalla persona, anche approssimato o abbreviato',
    '(«forno luce», «FL», «@fornoluce»). Restituisce i candidati con l’id, ordinati dal più',
    'probabile. Se ce n’è più di uno plausibile, chiedi alla persona quale intende: non scegliere',
    'da solo. Usa l’id restituito negli altri strumenti.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    query: z.string().min(1).max(100).describe('Il nome del cliente come lo dice la persona.'),
    includeArchived: z
      .boolean()
      .optional()
      .describe('true per cercare anche tra i clienti archiviati.'),
  }),
  output: z.strictObject({
    candidates: z.array(clientSchema.extend({ score: z.number() })),
  }),
  async run({ call, services }, input) {
    const clients = await readClients(services, call)
    const candidates = clients
      .filter((c) => input.includeArchived === true || !c.archived)
      .map((c) => ({
        ...c,
        score: clientMatchScore(input.query, {
          name: c.name,
          usernames: c.profiles.flatMap((p) =>
            p.accounts.flatMap((a) => (a.username ? [a.username] : [])),
          ),
        }),
      }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'it'))
      .slice(0, FIND_CLIENT_MAX)
    return { candidates }
  },
})

export const listClientsTool = defineMcpTool({
  name: 'list_clients',
  title: 'Elenca i clienti',
  description: [
    'Elenca i clienti che la persona vede, con i profili social (account Instagram e Pagina',
    'Facebook) e lo stato del loro collegamento: «ok», «warning», «error» o «reconnect» (va',
    'ricollegato nel pannello). Per cercarne uno per nome usa find_client.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    includeArchived: z.boolean().optional().describe('true per includere i clienti archiviati.'),
  }),
  output: z.strictObject({ clients: z.array(clientSchema), truncated: z.boolean() }),
  async run({ call, services }, input) {
    const clients = (await readClients(services, call)).filter(
      (c) => input.includeArchived === true || !c.archived,
    )
    return {
      clients: clients.slice(0, CLIENTS_MAX),
      truncated: clients.length > CLIENTS_MAX,
    }
  },
})

const accountDetailSchema = accountSchema.extend({
  health: z.enum(ACCOUNT_HEALTHS).nullable(),
  healthMessage: z.string().nullable(),
  /** can be a destination of a post now */
  selectable: z.boolean(),
  quota: z
    .strictObject({ used: z.number(), total: z.number(), checkedAt: momentSchema.nullable() })
    .nullable(),
})

function accountDetail(a: WorkspaceAccount, timeZone: string) {
  return {
    id: a.id,
    platform: a.platform,
    name: a.name,
    username: a.username,
    health: a.health,
    healthMessage: a.healthMessage,
    selectable: a.selectable,
    quota:
      a.quotaUsed === null || a.quotaTotal === null
        ? null
        : {
            used: a.quotaUsed,
            total: a.quotaTotal,
            checkedAt: momentOrNull(a.quotaCheckedAt, timeZone),
          },
  }
}

/** The client the person sees, by id; another agency's, or an unknown one, is not found. */
async function visibleClient(services: McpServices, call: AgentCall, workspaceId: string) {
  const found = (await listWorkspaces(services, call.actor)).find((w) => w.id === workspaceId)
  if (!found) throw workspaceNotFound()
  return found
}

const profilesOutput = z.array(z.strictObject({ accounts: z.array(accountDetailSchema) }))

export const listAccountsTool = defineMcpTool({
  name: 'list_accounts',
  title: 'Account social di un cliente',
  description: [
    'Gli account social di un cliente, raggruppati per profilo (Instagram e la sua Pagina',
    'Facebook), con lo stato: salute, se si può usare come destinazione di un post (selectable)',
    'e la quota di pubblicazioni di Instagram. Usa questi id come destinazioni dei post.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente') }),
  output: z.strictObject({ clientId: z.string(), profiles: profilesOutput }),
  async run({ call, services }, input) {
    const profiles = await listProfiles(services, call.actor, { workspaceId: input.clientId })
    const tz = call.organization.timeZone
    return {
      clientId: input.clientId,
      profiles: profiles.map((p) => ({ accounts: p.accounts.map((a) => accountDetail(a, tz)) })),
    }
  },
})

/** The latest posts a client's card shows. */
const CARD_POSTS = 5

export const getClientTool = defineMcpTool({
  name: 'get_client',
  title: 'Scheda di un cliente',
  description: [
    'La scheda di un cliente: profili e account con il loro stato, orario predefinito dei post,',
    'fasce orarie, etichette, modelli di caption, gruppi di account e gli ultimi post. Chiamalo',
    'prima di preparare un post per un cliente, per usare le sue regole invece di inventarle.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente') }),
  output: z.strictObject({
    id: z.string(),
    name: personText(),
    archived: z.boolean(),
    myRole: z.string(),
    panelUrl: z.string(),
    defaultPostTime: z.string().nullable().describe('HH:MM nel fuso dell’agenzia, o null'),
    timeSlots: z.array(
      z.strictObject({
        weekday: z.number().describe('1 lunedì … 7 domenica'),
        localTime: z.string(),
      }),
    ),
    profiles: profilesOutput,
    labels: z.array(z.strictObject({ id: z.string(), name: personText(), postCount: z.number() })),
    captionTemplates: z.array(
      z.strictObject({ id: z.string(), kind: z.string(), name: personText(), body: personText() }),
    ),
    accountGroups: z.array(
      z.strictObject({ id: z.string(), name: personText(), accountIds: z.array(z.string()) }),
    ),
    latestPosts: z.array(
      z.strictObject({
        id: z.string(),
        type: z.enum(POST_TYPES),
        state: z.enum(PUBLISHING_POST_STATUSES),
        when: momentSchema.nullable(),
        caption: personText(),
      }),
    ),
  }),
  async run({ call, services }, input) {
    const workspaceId = input.clientId
    const client = await visibleClient(services, call, workspaceId)
    const tz = call.organization.timeZone
    const deps = { uow: services.uow }
    const profiles = await listProfiles(deps, call.actor, { workspaceId })
    const slots = await listTimeSlots(deps, call.actor, { workspaceId })
    const labels = await listLabels(deps, call.actor, { workspaceId })
    const templates = await listCaptionTemplates(deps, call.actor, { workspaceId })
    const groups = await listAccountGroups(deps, call.actor, { workspaceId })
    const posts = await listPosts(deps, call.actor, { workspaceId, limit: CARD_POSTS })
    return {
      id: client.id,
      name: client.name,
      archived: client.archivedAt !== null,
      myRole: client.myRole,
      panelUrl: panelLink(services, call, clientPath(client)),
      defaultPostTime: client.defaultPostTime,
      timeSlots: slots.items.map((s) => ({ weekday: s.weekday, localTime: s.localTime })),
      profiles: profiles.map((p) => ({ accounts: p.accounts.map((a) => accountDetail(a, tz)) })),
      labels: labels.items.map((l) => ({ id: l.id, name: l.name, postCount: l.postCount })),
      captionTemplates: templates.items.map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        body: t.body,
      })),
      accountGroups: groups.items.map((g) => ({
        id: g.id,
        name: g.name,
        accountIds: g.accountIds,
      })),
      latestPosts: posts.items.map((p) => ({
        id: p.id,
        type: p.type,
        state: postStatusFromTargets(p.destinations.map((d) => d.status as TargetStatus)),
        when: momentOrNull(p.scheduledAt, tz),
        caption: p.caption.common,
      })),
    }
  },
})

export const clientTools = [findClientTool, listClientsTool, getClientTool, listAccountsTool]
