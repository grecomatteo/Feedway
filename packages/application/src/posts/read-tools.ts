import {
  PLATFORMS,
  POST_STATUSES,
  POST_TYPES,
  DomainError,
  PUBLISHING_POST_STATUSES,
  TARGET_STATUSES,
  isLocalDate,
  postStatusFromTargets,
  zonedToInstant,
  type TargetStatus,
} from '@app/domain'
import { z } from 'zod'
import { postViewData } from './agent-views.js'
import { listProfiles } from '../accounts/index.js'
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
import type { Translate } from '../ports/translator.js'
import { listWorkspaces, workspaceNotFound } from '../workspaces/index.js'
import { listAgendaIssues } from './agenda.js'
import { ACTIVITY_KINDS, getPostOutcome } from './outcome.js'
import { getPost, listPosts, type PostDto } from './read.js'
import { findNextFreeSlot } from './time-slots.js'

// Reading the posts for an agent (spec agenti e MCP §6.2): the same use cases as the panel's
// routes, their answers made short, dates written out in the agency's zone, captions marked as
// people's text.

/** Posts a page of `list_posts` holds at most. */
export const LIST_POSTS_MAX = 50
/** A caption in a list: its start, enough to tell two posts apart. */
export const CAPTION_START = 280

/** The short form of a post every tool of the posts answers with. */
export const postSummarySchema = z.strictObject({
  postId: z.string(),
  clientId: z.string(),
  status: z.enum(PUBLISHING_POST_STATUSES),
  version: z.number(),
  type: z.enum(POST_TYPES),
  when: momentSchema.nullable(),
  panelUrl: z.string(),
})

const captionStart = (text: string) => {
  const chars = Array.from(text.trim())
  return chars.length > CAPTION_START
    ? `${chars.slice(0, CAPTION_START).join('')}…`
    : chars.join('')
}

/** «In pubblicazione», «Non uscito»…: the state the panel shows, from the destinations. */
export const stateOf = (post: Pick<PostDto, 'destinations'>) =>
  postStatusFromTargets(post.destinations.map((d) => d.status as TargetStatus))

/** The client the person sees: its slug makes the panel's links. */
async function clientOf(services: McpServices, call: AgentCall, clientId: string) {
  const found = (await listWorkspaces(services, call.actor)).find((w) => w.id === clientId)
  if (!found) throw workspaceNotFound()
  return found
}

const postUrl = (services: McpServices, call: AgentCall, slug: string, postId: string) =>
  panelLink(services, call, `spazi/${slug}/post/${postId}`)

function summary(
  services: McpServices,
  call: AgentCall,
  slug: string,
  post: PostDto,
): z.infer<typeof postSummarySchema> {
  return {
    postId: post.id,
    clientId: post.workspaceId,
    status: stateOf(post),
    version: post.version,
    type: post.type,
    when: momentOrNull(post.scheduledAt, call.organization.timeZone),
    panelUrl: postUrl(services, call, slug, post.id),
  }
}

export const listPostsTool = defineMcpTool({
  name: 'list_posts',
  title: 'Elenca i post di un cliente',
  description: [
    'I post di un cliente, dal più recente, a pagine: per stato salvato (draft = bozza,',
    'scheduled = programmato, anche se già uscito, cancelled = annullato) e con una ricerca nel',
    'testo delle caption. Ogni post ha lo stato che mostra il pannello (status: published,',
    'failed, partial…). Per i post di un periodo usa get_calendar; per quelli non riusciti',
    'list_issues. Per la pagina dopo passa nextCursor in cursor.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    status: z.enum(POST_STATUSES).optional(),
    text: z.string().max(100).optional().describe('Parole da cercare nelle caption.'),
    cursor: z.string().max(64).optional(),
    limit: z.number().int().min(1).max(LIST_POSTS_MAX).optional(),
  }),
  output: z.strictObject({
    posts: z.array(postSummarySchema.extend({ caption: personText(), mediaCount: z.number() })),
    nextCursor: z.string().nullable(),
  }),
  async run({ call, services }, input) {
    const client = await clientOf(services, call, input.clientId)
    const page = await listPosts(services, call.actor, {
      workspaceId: client.id,
      ...(input.status === undefined ? {} : { status: input.status }),
      ...(input.text === undefined ? {} : { text: input.text }),
      ...(input.cursor === undefined ? {} : { before: input.cursor }),
      limit: input.limit ?? 20,
    })
    return {
      posts: page.items.map((p) => ({
        ...summary(services, call, client.slug, p),
        caption: captionStart(p.caption.common || p.caption.instagram || p.caption.facebook || ''),
        mediaCount: p.media.length,
      })),
      nextCursor: page.next,
    }
  },
})

const destinationSchema = z.strictObject({
  accountId: z.string(),
  platform: z.enum(PLATFORMS).nullable(),
  account: personText().nullable(),
  status: z.enum(TARGET_STATUSES),
})

export const getPostTool = defineMcpTool({
  name: 'get_post',
  title: 'Leggi un post',
  description: [
    'Un post completo: tipo, stato, data, caption comune e per piattaforma, file, destinazioni',
    '(account) con il loro stato, etichette e la versione. La versione serve per modificarlo:',
    'se nel frattempo è cambiato, la modifica viene rifiutata e va riletto. Per l’esito della',
    'pubblicazione usa get_post_outcome.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente'), postId: idInput('del post') }),
  output: postSummarySchema.extend({
    caption: z.strictObject({
      common: personText(),
      instagram: personText().optional(),
      facebook: personText().optional(),
    }),
    media: z.array(
      z.strictObject({
        mediaId: z.string(),
        kind: z.string().nullable(),
        name: personText().nullable(),
        status: z.string(),
        width: z.number().nullable(),
        height: z.number().nullable(),
        durationMs: z.number().nullable(),
      }),
    ),
    destinations: z.array(destinationSchema),
    labelIds: z.array(z.string()),
    shareToFeed: z.boolean(),
    instagramCollaborators: z.array(personText()),
    inTrash: z.boolean(),
  }),
  view: { app: 'post', data: (ctx, out) => postViewData(ctx, out.clientId, out.postId) },
  async run({ call, services }, input) {
    const client = await clientOf(services, call, input.clientId)
    const post = await getPost(services, call.actor, {
      workspaceId: client.id,
      postId: input.postId,
    })
    const accounts = new Map(
      (await listProfiles(services, call.actor, { workspaceId: client.id }))
        .flatMap((p) => p.accounts)
        .map((a) => [a.id, a]),
    )
    return {
      ...summary(services, call, client.slug, post),
      caption: post.caption,
      media: post.media.map((m) => ({
        mediaId: m.id,
        kind: m.kind,
        name: m.originalName,
        status: m.status,
        width: m.width,
        height: m.height,
        durationMs: m.durationMs,
      })),
      destinations: post.destinations.map((d) => {
        const account = accounts.get(d.accountId)
        return {
          accountId: d.accountId,
          platform: account?.platform ?? null,
          account: account ? (account.username ?? account.name) : null,
          status: d.status,
        }
      }),
      labelIds: post.labelIds,
      shareToFeed: post.shareToFeed,
      instagramCollaborators: post.instagramCollaborators,
      inTrash: post.trashedAt !== null,
    }
  },
})

/** The panel's words for a code of Feedway, or null when it has none. */
function wordsOf(t: Translate, key: string, values: Record<string, string> = {}): string | null {
  try {
    return t(key, values)
  } catch {
    return null
  }
}

export const getPostOutcomeTool = defineMcpTool({
  name: 'get_post_outcome',
  title: 'Esito di un post',
  description: [
    'Com’è andata la pubblicazione di un post, account per account: uscito (con il link al post',
    'su Instagram o Facebook), non uscito con l’errore spiegato, in verifica o in attesa di un',
    'nuovo tentativo, o tolto da Instagram o Facebook dopo l’uscita (removed: solo una persona lo',
    'pubblica di nuovo, dal pannello). Con la cronologia di chi ha fatto cosa. Usalo per «com’è andato il reel di',
    'ieri?» dopo averlo trovato con get_calendar o list_posts.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente'), postId: idInput('del post') }),
  output: z.strictObject({
    postId: z.string(),
    destinations: z.array(
      z.strictObject({
        accountId: z.string(),
        status: z.enum(TARGET_STATUSES),
        permalink: z.string().nullable(),
        publishedAt: momentSchema.nullable(),
        errorCode: z.string().nullable(),
        error: z.string().nullable().describe('L’errore come lo dice il pannello.'),
        problem: z.string().nullable(),
        nextAttemptAt: momentSchema.nullable(),
      }),
    ),
    activity: z.array(
      z.strictObject({
        at: momentSchema,
        kind: z.enum(ACTIVITY_KINDS),
        by: personText().nullable(),
        accountId: z.string().nullable(),
        errorCode: z.string().nullable(),
      }),
    ),
  }),
  async run({ call, services }, input) {
    const client = await clientOf(services, call, input.clientId)
    const outcome = await getPostOutcome(services, call.actor, {
      workspaceId: client.id,
      postId: input.postId,
      preview: false,
    })
    const tz = call.organization.timeZone
    return {
      postId: input.postId,
      destinations: outcome.destinations.map((d) => ({
        accountId: d.accountId,
        status: d.status,
        permalink: d.permalink,
        publishedAt: momentOrNull(d.publishedAt, tz),
        errorCode: d.errorCode,
        error:
          d.errorCode === null
            ? null
            : wordsOf(services.translate, `publishing.errors.${d.errorCode}`),
        problem: d.problem,
        nextAttemptAt: momentOrNull(d.nextAttemptAt, tz),
      })),
      activity: outcome.activity.map((a) => ({
        at: momentOf(a.at, tz),
        kind: a.kind,
        by: a.actorName,
        accountId: a.accountId,
        errorCode: a.errorCode,
      })),
    }
  },
})

/** «Da sistemare» an answer lists at most. */
export const ISSUES_MAX = 100

export const listIssuesTool = defineMcpTool({
  name: 'list_issues',
  title: 'Cosa è da sistemare',
  description: [
    'Le cose da sistemare, come «Da sistemare» del pannello: post non usciti o da controllare,',
    'profili da ricollegare o con avvisi, file non riusciti. Di tutti i clienti o di uno. Ogni',
    'voce dice cosa è successo e dove aprirla nel pannello: proponi alla persona cosa fare,',
    'non riprovare da solo.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente').optional() }),
  output: z.strictObject({
    issues: z.array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('post'),
          clientId: z.string(),
          postId: z.string(),
          type: z.enum(POST_TYPES),
          status: z.string(),
          when: momentSchema,
          platforms: z.array(z.enum(PLATFORMS)),
          reason: z.string().nullable(),
          reasonText: z.string().nullable(),
          caption: personText(),
          notOut: z.number(),
        }),
        z.strictObject({
          kind: z.literal('profile'),
          clientId: z.string(),
          name: personText(),
          platform: z.enum(PLATFORMS),
          link: z
            .enum(['reconnect', 'inactive', 'error', 'warning'])
            .describe(
              'inactive: Meta non dà più l’account, che non pubblica finché non viene riattivato da Impostazioni → Meta.',
            ),
          scheduledPosts: z.number(),
        }),
        z.strictObject({
          kind: z.literal('media'),
          clientId: z.string(),
          mediaId: z.string(),
          name: personText(),
          failedAt: momentSchema,
          retryable: z.boolean(),
        }),
      ]),
    ),
    truncated: z.boolean(),
  }),
  async run({ call, services }, input) {
    const { items } = await listAgendaIssues(services, call.actor, {
      ...(input.clientId === undefined ? {} : { workspaceId: input.clientId }),
    })
    const tz = call.organization.timeZone
    const issues = items.slice(0, ISSUES_MAX).map((i) => {
      switch (i.kind) {
        case 'post':
          return {
            kind: i.kind,
            clientId: i.workspaceId,
            postId: i.postId,
            type: i.type,
            status: i.status,
            when: momentOf(i.scheduledAt, tz),
            platforms: i.platforms,
            reason: i.reason,
            reasonText:
              i.reason === null
                ? null
                : (wordsOf(services.translate, `publishing.errors.${i.reason}`) ??
                  wordsOf(services.translate, `today.issues.post.reason.${i.reason}`)),
            caption: i.text,
            notOut: i.notOut,
          }
        case 'profile':
          return {
            kind: i.kind,
            clientId: i.workspaceId,
            name: i.name,
            platform: i.platform,
            link: i.link,
            scheduledPosts: i.scheduled,
          }
        case 'media':
          return {
            kind: i.kind,
            clientId: i.workspaceId,
            mediaId: i.mediaId,
            name: i.name,
            failedAt: momentOf(i.failedAt, tz),
            retryable: i.retryable,
          }
      }
    })
    return { issues, truncated: items.length > ISSUES_MAX }
  },
})

const localTimeInput = () =>
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .describe('Un’ora HH:MM nel fuso dell’agenzia.')

export const nextFreeSlotTool = defineMcpTool({
  name: 'next_free_slot',
  title: 'Prossima fascia libera',
  description: [
    'La prossima fascia oraria libera di un cliente (le fasce sono nella sua scheda, get_client),',
    'da adesso o dopo il giorno e l’ora indicati. Restituisce null se il cliente non ha fasce o',
    'sono tutte occupate nei prossimi mesi. Per preparare più post sulle fasce libere non serve:',
    'preview_bulk_schedule le sceglie da sé per ogni riga senza giorno e ora.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    afterDate: localDateInput().optional(),
    afterTime: localTimeInput().optional(),
  }),
  output: z.strictObject({ slot: momentSchema.nullable() }),
  async run({ call, services }, input) {
    const tz = call.organization.timeZone
    if (input.afterDate !== undefined && !isLocalDate(input.afterDate))
      throw new DomainError('VALIDATION', 'Data non valida', { field: 'afterDate' })
    const after =
      input.afterDate === undefined
        ? undefined
        : zonedToInstant(input.afterDate, input.afterTime ?? '00:00', tz).instant
    const found = await findNextFreeSlot(services, call.actor, {
      workspaceId: input.clientId,
      ...(after === undefined ? {} : { after }),
    })
    return { slot: found.slot === null ? null : momentOf(found.slot.at, tz) }
  },
})

export const postReadTools = [
  listPostsTool,
  getPostTool,
  getPostOutcomeTool,
  listIssuesTool,
  nextFreeSlotTool,
]
