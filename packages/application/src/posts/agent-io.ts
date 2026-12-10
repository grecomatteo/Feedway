import {
  DomainError,
  POST_TYPES,
  RULE_OPTIONS,
  ruleMessage,
  type OrgActor,
  type RuleReport,
} from '@app/domain'
import { z } from 'zod'
import { isUuid } from '../identity/index.js'
import type { AgentCall, McpServices, McpToolContext } from '../mcp-tool.js'
import {
  idInput,
  localDateInput,
  momentOrNull,
  momentSchema,
  panelLink,
  personText,
} from '../mcp-output.js'
import type { RequestContext } from '../request-context.js'
import { workspaceNotFound } from '../workspaces/index.js'
import type { PostsDeps } from './common.js'
import type { PostDto } from './read.js'

// What the tools of the posts share (plan 10 Tasks M6 and M8, spec agenti e MCP §6.4): the
// fields an agent writes a post with, a post as the agent reads it back, the checks in the
// panel's words, and the accounts named the way a person names them.

export const clientIdInput = idInput('del cliente (da find_client o list_clients)')
export const postIdInput = idInput('del post')
export const versionInput = z
  .number()
  .int()
  .min(1)
  .describe(
    'La versione del post letta per ultima (campo version). Se nel frattempo qualcuno lo ha cambiato, Feedway risponde CONFLICT: rileggi il post e riproponi la modifica.',
  )
export const localTimeInput = () =>
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .describe('Un’ora HH:MM nel fuso dell’agenzia (vedi get_context).')

const CAPTION_MAX = 5_000

/** The fields of a post's content, as the agent writes them: all optional on a change. */
export const contentFields = {
  type: z
    .enum(POST_TYPES)
    .describe('photo (una foto), carousel (da 2 a 10 file), reel (un video), story (una storia).'),
  mediaIds: z
    .array(idInput('di un file della libreria del cliente'))
    .max(10)
    .describe('I file del post, nell’ordine in cui escono (da search_media o upload_media).'),
  caption: z
    .string()
    .max(CAPTION_MAX)
    .describe('Il testo comune a tutte le piattaforme. Una storia non ha testo.'),
  captionByPlatform: z
    .strictObject({
      instagram: z.string().max(CAPTION_MAX).optional(),
      facebook: z.string().max(CAPTION_MAX).optional(),
    })
    .describe('Un testo diverso solo per Instagram o solo per Facebook, quando serve.'),
  accounts: z
    .array(z.string().min(1).max(120))
    .max(20)
    .describe(
      'Dove esce: id degli account (da list_accounts) oppure il nome utente Instagram («@forno.luce») o il nome della Pagina Facebook, esattamente come lo restituisce Feedway.',
    ),
  allAccounts: z
    .boolean()
    .describe('true: su tutti gli account attivi del cliente, al posto di `accounts`.'),
  labelIds: z.array(idInput('di un’etichetta (da list_labels)')).max(20),
  shareToFeed: z.boolean().describe('Solo per i reel: true (di base) lo mostra anche nel profilo.'),
  choices: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(200).describe('La chiave (key) dell’avviso, da `checks`.'),
        option: z
          .enum(RULE_OPTIONS)
          .describe(
            'Una delle opzioni dell’avviso. Ritagliare al centro è `crop` per una foto o una copertina e `crop_center` per un reel: Feedway accetta l’uno per l’altro.',
          ),
      }),
    )
    .max(30)
    .describe(
      'Le risposte agli avvisi dei controlli che le chiedono: per ognuno la sua chiave e l’opzione scelta dalla persona.',
    ),
}

/** The new content of a post: what `create_post_draft` and `schedule_post` take. */
export const newPostInput = z.strictObject({
  clientId: clientIdInput,
  type: contentFields.type,
  mediaIds: contentFields.mediaIds.optional(),
  caption: contentFields.caption.optional(),
  captionByPlatform: contentFields.captionByPlatform.optional(),
  accounts: contentFields.accounts.optional(),
  allAccounts: contentFields.allAccounts.optional(),
  localDate: localDateInput().optional(),
  localTime: localTimeInput().optional(),
  labelIds: contentFields.labelIds.optional(),
  shareToFeed: contentFields.shareToFeed.optional(),
  choices: contentFields.choices.optional(),
})
export type NewPostInput = z.output<typeof newPostInput>

const problemSchema = z.strictObject({
  level: z.enum(['block', 'warning', 'fix']),
  code: z.string(),
  key: z.string(),
  title: z.string(),
  text: z.string(),
  platform: z.string().nullable(),
  options: z.array(z.strictObject({ option: z.string(), label: z.string() })),
  recommended: z.string().nullable(),
  chosen: z.string().nullable(),
})

export const checksSchema = z
  .strictObject({
    canSchedule: z
      .boolean()
      .describe('true: nessun blocco e una scelta per ogni avviso, si può programmare.'),
    problems: z
      .array(problemSchema)
      .describe(
        'block: impedisce di programmare; warning: va scelta un’opzione (in `choices`); fix: Feedway sistema il file da solo.',
      ),
  })
  .describe('I controlli di Meta e di Feedway, come li mostra il pannello.')
export type ChecksOutput = z.input<typeof checksSchema>

const PROBLEMS_MAX = 30

/** The checks as the panel words them; a text that cannot be written keeps its code. */
export function checksOf(report: RuleReport, translate: McpServices['translate']): ChecksOutput {
  const unresolved = new Set(report.unresolved)
  const problems = report.outcomes
    // blocks first, then the warnings still to answer, then the rest
    .slice()
    .sort((a, b) => rank(a, unresolved) - rank(b, unresolved))
    .slice(0, PROBLEMS_MAX)
    .map((o) => {
      let words: { title: string; text: string; options: string[] }
      try {
        words = ruleMessage(
          {
            code: o.code,
            params: o.params,
            ...(o.platform && { platform: o.platform }),
            ...(o.options && { options: o.options }),
          },
          translate,
        )
      } catch {
        words = { title: o.code, text: '', options: [...(o.options ?? [])] }
      }
      return {
        level: o.level,
        code: o.code,
        key: o.key,
        title: words.title,
        text: words.text,
        platform: o.platform ?? null,
        options: (o.options ?? []).map((option, i) => ({
          option,
          label: words.options[i] ?? option,
        })),
        recommended: o.recommended ?? null,
        chosen: o.chosen ?? null,
      }
    })
  return { canSchedule: report.canSchedule, problems }
}

function rank(o: RuleReport['outcomes'][number], unresolved: ReadonlySet<string>) {
  if (o.level === 'block') return 0
  if (unresolved.has(o.key)) return 1
  return o.level === 'warning' ? 2 : 3
}

/** A post as the agent reads it back. */
export const postSchema = z.strictObject({
  postId: z.string(),
  clientId: z.string(),
  status: z.string(),
  version: z.number(),
  type: z.enum(POST_TYPES),
  when: momentSchema.nullable(),
  caption: personText(),
  captionByPlatform: z.strictObject({
    instagram: personText().optional(),
    facebook: personText().optional(),
  }),
  mediaIds: z.array(z.string()),
  destinations: z.array(z.strictObject({ accountId: z.string(), status: z.string() })),
  labelIds: z.array(z.string()),
  /** «con Claude» */
  agentVia: z.string().nullable(),
  panelUrl: z.string().describe('Il post nel pannello di Feedway, da dare alla persona.'),
})
export type PostOutput = z.input<typeof postSchema>

/** The client's slug, for the links into the panel: read where the person sees the client. */
export async function clientSlug(
  services: Pick<McpServices, 'uow'>,
  call: AgentCall,
  workspaceId: string,
): Promise<string> {
  if (!isUuid(workspaceId)) throw workspaceNotFound()
  const workspace = await services.uow.run(
    { organizationId: call.organization.id, userId: call.person.id },
    (tx) => tx.workspaces.findVisibleById(call.actor, workspaceId),
  )
  if (!workspace) throw workspaceNotFound()
  return workspace.slug
}

export const postPanelUrl = (
  services: Pick<McpServices, 'panelUrl'>,
  call: AgentCall,
  slug: string,
  postId: string,
) => panelLink(services, call, `spazi/${slug}/post/${postId}`)

export function postOutput(
  services: Pick<McpServices, 'panelUrl'>,
  call: AgentCall,
  slug: string,
  dto: PostDto,
): PostOutput {
  const { common, ...byPlatform } = dto.caption
  return {
    postId: dto.id,
    clientId: dto.workspaceId,
    status: dto.status,
    version: dto.version,
    type: dto.type,
    when: momentOrNull(dto.scheduledAt, dto.timezone),
    caption: common,
    captionByPlatform: byPlatform,
    mediaIds: dto.media.map((m) => m.id),
    destinations: dto.destinations.map((d) => ({ accountId: d.accountId, status: d.status })),
    labelIds: dto.labelIds,
    agentVia: dto.agentVia,
    panelUrl: postPanelUrl(services, call, slug, dto.id),
  }
}

/** The person's helpers, as every use case wants them: the actor and the request. */
export const asPerson = (ctx: McpToolContext): { actor: OrgActor; request: RequestContext } => ({
  actor: ctx.call.actor,
  request: ctx.call.request,
})

/** What the posts' use cases need, from the server's services. */
export const postsDeps = (services: McpServices): PostsDeps => ({
  uow: services.uow,
  clock: services.clock,
  queue: services.queue,
  logger: services.logger,
  ids: services.ids,
  newPublicToken: services.newPublicToken,
  platformRules: services.platformRules,
  publishingHistory: services.publishingHistory,
})

const accountNotFound = (name: string) =>
  new DomainError(
    'VALIDATION',
    `L’account «${name}» non è tra quelli del cliente: usa list_accounts per vedere i suoi account.`,
    { field: 'accounts' },
  )

const normalized = (name: string) => name.trim().replace(/^@/, '').toLowerCase()

/**
 * The accounts named by the agent, as ids: an id of the client, an Instagram username («@» in
 * front matches usernames only) or a Page's name exactly as Feedway gives them, among the
 * client's active accounts (those list_accounts shows), or all of them. A name that
 * fits none, or more than one, is refused with what to do: the server never guesses (§9.2).
 * The use case checks every id again: an id of another client is «not found».
 */
export async function resolveAccounts(
  services: Pick<McpServices, 'uow'>,
  call: AgentCall,
  workspaceId: string,
  input: { accounts?: readonly string[] | undefined; allAccounts?: boolean | undefined },
): Promise<string[] | undefined> {
  if (input.accounts === undefined && input.allAccounts !== true) return undefined
  if (input.accounts !== undefined && input.allAccounts === true)
    throw new DomainError('VALIDATION', 'Indica `accounts` oppure `allAccounts`, non tutti e due', {
      field: 'accounts',
    })
  const names = input.accounts ?? []
  if (input.allAccounts !== true && names.every(isUuid)) return [...new Set(names)]
  if (!isUuid(workspaceId)) throw workspaceNotFound()
  const accounts = await services.uow.run(
    { organizationId: call.organization.id, userId: call.person.id },
    async (tx) => {
      // a client the person does not see has no accounts to name
      if (!(await tx.workspaces.findVisibleById(call.actor, workspaceId))) throw workspaceNotFound()
      return tx.accounts.list(call.organization.id, { workspaceIds: [workspaceId] })
    },
  )
  if (input.allAccounts === true) {
    const active = accounts.filter((a) => a.active).map((a) => a.id)
    if (active.length === 0)
      throw new DomainError('VALIDATION', 'Il cliente non ha account attivi collegati', {
        field: 'allAccounts',
      })
    return active
  }
  // the accounts list_accounts shows: an old one, disconnected, never makes a name ambiguous
  const shown = accounts.filter((a) => a.active)
  const ids = names.map((name) => {
    if (isUuid(name)) return name
    const wanted = normalized(name)
    // «@forno.luce» is an Instagram username, never a Page's name
    const usernameOnly = name.trim().startsWith('@')
    const found = shown.filter(
      (a) =>
        (a.username !== null && normalized(a.username) === wanted) ||
        (!usernameOnly && normalized(a.name) === wanted),
    )
    if (found.length === 1 && found[0]) return found[0].id
    if (found.length > 1)
      throw new DomainError(
        'VALIDATION',
        `«${name}» corrisponde a più account del cliente: indica l’id (da list_accounts).`,
        { field: 'accounts' },
      )
    throw accountNotFound(name)
  })
  return [...new Set(ids)]
}

/** The content of the agent's input as the use cases take it. */
type ContentInput = {
  [K in Exclude<keyof NewPostInput, 'clientId' | 'type'>]?: NewPostInput[K] | undefined
}

export function contentOf(
  input: ContentInput,
  accountIds: string[] | undefined,
): {
  mediaIds?: string[]
  caption?: { common: string; instagram?: string; facebook?: string }
  destinations?: { accountId: string }[]
  when?: { localDate: string; localTime: string } | null
  labelIds?: string[]
  shareToFeed?: boolean
  choices?: { key: string; option: (typeof RULE_OPTIONS)[number] }[]
} {
  const caption =
    input.caption === undefined && input.captionByPlatform === undefined
      ? undefined
      : {
          common: input.caption ?? '',
          ...(input.captionByPlatform?.instagram !== undefined && {
            instagram: input.captionByPlatform.instagram,
          }),
          ...(input.captionByPlatform?.facebook !== undefined && {
            facebook: input.captionByPlatform.facebook,
          }),
        }
  if ((input.localDate === undefined) !== (input.localTime === undefined))
    throw new DomainError(
      'VALIDATION',
      'Indica il giorno e l’ora insieme (localDate e localTime)',
      {
        field: input.localDate === undefined ? 'localDate' : 'localTime',
      },
    )
  return {
    ...(input.mediaIds !== undefined && { mediaIds: [...input.mediaIds] }),
    ...(caption !== undefined && { caption }),
    ...(accountIds !== undefined && {
      destinations: accountIds.map((accountId) => ({ accountId })),
    }),
    ...(input.localDate !== undefined &&
      input.localTime !== undefined && {
        when: { localDate: input.localDate, localTime: input.localTime },
      }),
    ...(input.labelIds !== undefined && { labelIds: [...input.labelIds] }),
    ...(input.shareToFeed !== undefined && { shareToFeed: input.shareToFeed }),
    ...(input.choices !== undefined && { choices: input.choices.map((c) => ({ ...c })) }),
  }
}
