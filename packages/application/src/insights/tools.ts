import {
  ACCOUNT_NUMBERS,
  DomainError,
  INSIGHTS_REFRESH_EVERY_MINUTES,
  INSIGHTS_VIEW_PERIODS,
  INSIGHTS_CONTACT_TAPS_NOTE,
  INSIGHTS_INSTAGRAM_VIEWS_NOTE,
  INTERACTION_KINDS,
  POST_NUMBERS,
  TOP_POSTS_ORDERS,
  previousPeriod,
  type NumberWithChange,
  type PostNumber,
} from '@app/domain'
import { z } from 'zod'
import { defineMcpTool, type AgentCall, type McpServices } from '../mcp-tool.js'
import {
  idInput,
  localDateInput,
  momentOrNull,
  momentSchema,
  panelLink,
  personText,
} from '../mcp-output.js'
import { listWorkspaces, workspaceNotFound } from '../workspaces/index.js'
import { exportInsightsCsv } from './csv.js'
import {
  TOP_POSTS_MAX,
  getClientInsights,
  getPostInsights,
  getStatsPostInsights,
  periodSpan,
  type ClientInsightsDto,
  type InsightsPeriodInput,
  type PostInsightsTargetView,
} from './read.js'
import { requestPeriodTotals } from './collect.js'
import { missingPeriodTotals, refreshClientInsights, refreshPostInsights } from './refresh.js'
import { INSIGHTS_SECTIONS } from './settings.js'

// The statistics for an agent (plan 12b, Task S5): the same use cases as the panel's page, with
// the same permission (`insights.read`), the same clients and the module on. The numbers are
// Meta's, read by Feedway every 6 hours; «Aggiorna ora» keeps its 5 minutes and Meta's 50%.

/** A reminder the agent passes on with any number. */
export const META_NUMBERS_NOTE =
  'I numeri sono quelli di Meta, letti da Feedway ogni 6 ore: possono arrivare con fino a 48 ore di ritardo.'
const FACEBOOK_DAYS_NOTE =
  'Le Pagine Facebook contano i giorni nell’ora del Pacifico, come Meta: un giorno può spostarsi di qualche ora.'

const ACCOUNT_STATUS_WORDS = {
  ok: 'Numeri letti.',
  arriving: 'I primi numeri arrivano con la prossima lettura (entro 6 ore).',
  permission_missing:
    'Il collegamento non ha il permesso per le statistiche: va ricollegato con i permessi nuovi.',
  rejected: 'Meta ha rifiutato la lettura delle statistiche di questo account.',
  waiting: 'Meta ha chiesto di aspettare: i numeri arrivano alla prossima lettura.',
  unavailable: 'Statistiche non disponibili per questo account.',
} as const

/** The client the person sees: its slug makes the panel's links. */
async function clientOf(services: McpServices, call: AgentCall, clientId: string) {
  const found = (await listWorkspaces(services, call.actor)).find((w) => w.id === clientId)
  if (!found) throw workspaceNotFound()
  return found
}

const periodFields = {
  period: z
    .enum(INSIGHTS_VIEW_PERIODS)
    .optional()
    .describe(
      'last_7, last_28 (se manca), last_90, this_month, last_month, this_year; custom con from e to.',
    ),
  from: localDateInput().optional().describe('Primo giorno del periodo custom (AAAA-MM-GG).'),
  to: localDateInput()
    .optional()
    .describe('Ultimo giorno del periodo custom (AAAA-MM-GG), al più oggi.'),
}

const accountIdsField = z
  .array(idInput('dell’account'))
  .max(20)
  .optional()
  .describe('Solo questi account del cliente (da list_accounts); se manca, tutti.')

/** The period as the use cases take it: `from`/`to` make it custom. */
function periodOf(input: {
  period?: string | undefined
  from?: string | undefined
  to?: string | undefined
}): InsightsPeriodInput {
  if (input.from !== undefined || input.to !== undefined || input.period === 'custom') {
    if (input.from === undefined || input.to === undefined)
      throw new DomainError('VALIDATION', 'Per un periodo custom servono from e to', {
        reason: 'period_invalid',
      })
    return { kind: 'custom', from: input.from, to: input.to }
  }
  return { kind: (input.period ?? 'last_28') as Exclude<InsightsPeriodInput['kind'], 'custom'> }
}

/**
 * The page's reading. The reach of a period Feedway lacks is asked to Meta by the worker (the
 * MCP process reaches no internet, point 7 of the 0.20.0 test): `totalsAsked` says the agent to
 * call again in a minute.
 */
async function readInsights(
  services: McpServices,
  call: AgentCall,
  input: {
    workspaceId: string
    period: InsightsPeriodInput
    accountIds?: readonly string[]
    order?: (typeof TOP_POSTS_ORDERS)[number]
  },
): Promise<{ dto: ClientInsightsDto; totalsAsked: boolean }> {
  const dto = await getClientInsights(services, call.actor, input)
  const missingReach = dto.accounts.some(
    (a) =>
      a.status === 'ok' &&
      (a.summary.numbers.reach.value === null || a.summary.numbers.reach.previous === null),
  )
  if (!missingReach) return { dto, totalsAsked: false }
  const span = periodSpan(input.period, dto.today)
  const missing = await missingPeriodTotals(services, call.actor, {
    workspaceId: input.workspaceId,
    spans: [span, previousPeriod(span)],
    ...(input.accountIds ? { accountIds: input.accountIds } : {}),
  })
  if (missing.length === 0) return { dto, totalsAsked: false }
  await requestPeriodTotals(services, { organizationId: call.actor.organizationId }, missing)
  // a job of the account already waiting drops this one: the next call asks again
  return { dto, totalsAsked: true }
}

const changeSchema = z
  .strictObject({ kind: z.enum(['percent', 'count', 'previous']), value: z.number() })
  .nullable()
  .describe(
    'Sul periodo prima, lungo uguale: percent in %, count in numero (follower guadagnati), previous il numero di prima quando è sotto 50 (una percentuale non direbbe niente). null: nessun confronto, anche quando nel periodo prima mancano dei giorni.',
  )
const numberSchema = z.strictObject({
  value: z.number().nullable().describe('null: Meta non l’ha dato per questo periodo.'),
  previous: z.number().nullable(),
  change: changeSchema,
})
const numberOf = (n: NumberWithChange) => ({
  value: n.value,
  previous: n.previous,
  change: n.change,
})
const recordOf = <K extends string>(keys: readonly K[], value: z.ZodType) =>
  z.strictObject(Object.fromEntries(keys.map((k) => [k, value])) as Record<K, z.ZodType>)

const spanSchema = z.strictObject({ from: z.string(), to: z.string() })

const postNumbersSchema = z
  .partialRecord(z.enum(POST_NUMBERS), z.number())
  .describe('I numeri che Meta ha dato per il post; uno che manca non è disponibile.')

const statsPostSchema = z.strictObject({
  statsId: z.string().describe('Per get_post_insights e refresh_insights.'),
  accountId: z.string(),
  platform: z.enum(['instagram', 'facebook']),
  kind: z.string(),
  publishedAt: momentSchema.nullable(),
  permalink: z.string().nullable(),
  title: personText().nullable().describe('Prima riga della caption, per un post di Feedway.'),
  postId: z.string().nullable().describe('Il post di Feedway, se è nato in Feedway.'),
  panelUrl: z.string().nullable(),
  numbers: postNumbersSchema,
})

const numbersOf = (n: Partial<Record<PostNumber, number>>) => ({ ...n })

const accountSchema = z.strictObject({
  accountId: z.string(),
  platform: z.enum(['instagram', 'facebook']),
  name: personText(),
  username: personText().nullable(),
  status: z.enum(['ok', 'arriving', 'permission_missing', 'rejected', 'waiting', 'unavailable']),
  statusText: z.string(),
  readAt: momentSchema.nullable().describe('L’ultima volta che Feedway ha letto i numeri da Meta.'),
  refreshAfter: momentSchema
    .nullable()
    .describe('Da quando si può usare di nuovo refresh_insights; null: già adesso.'),
  fewFollowers: z.boolean().describe('Sotto i 100 follower Meta non dà follow e unfollow.'),
  partialFrom: z
    .string()
    .nullable()
    .describe(
      'Periodo parziale: Feedway ha i giorni di questo account solo da qui (lo storico arriva ancora, o è più vecchio di quanto Meta conserva). Le somme dei giorni contano solo da qui: dillo alla persona.',
    ),
  numbers: recordOf(ACCOUNT_NUMBERS, numberSchema),
  followersGained: z.number().nullable(),
  interactions: recordOf(INTERACTION_KINDS, numberSchema),
  posts: numberSchema,
  stories: z.number(),
  byType: z.array(
    z.strictObject({
      type: z.string(),
      posts: z.number(),
      avgViews: z.number().nullable(),
      avgInteractions: z.number().nullable(),
    }),
  ),
  series: z
    .strictObject({
      days: z.array(z.string()),
      followers: z.array(z.number().nullable()),
      views: z.array(z.number().nullable()),
      reach: z.array(z.number().nullable()),
    })
    .describe('Un valore per giorno, nell’ordine di days; null: nessun numero quel giorno.'),
})

const clientSchema = z.strictObject({ clientId: z.string(), name: personText() })

function topPostOf(
  services: McpServices,
  call: AgentCall,
  slug: string,
  p: ClientInsightsDto['topPosts'][number],
) {
  return {
    statsId: p.id,
    accountId: p.accountId,
    platform: p.platform,
    kind: p.kind,
    publishedAt: momentOrNull(p.publishedAt, call.organization.timeZone),
    permalink: p.permalink,
    title: p.title,
    postId: p.postId,
    panelUrl: p.postId ? panelLink(services, call, `spazi/${slug}/post/${p.postId}`) : null,
    numbers: numbersOf(p.numbers),
  }
}

const INSTAGRAM_VIEWS_NOTE = `${INSIGHTS_INSTAGRAM_VIEWS_NOTE} Dillo alla persona quando riporti le visualizzazioni.`
const CONTACT_TAPS_NOTE = `contactTaps = ${INSIGHTS_CONTACT_TAPS_NOTE} Non chiamarli clic sul link.`
const TOTALS_ASKED_NOTE =
  'La copertura di questo periodo non è ancora in Feedway (reach null): Feedway l’ha appena chiesta a Meta. Richiama get_insights tra un paio di minuti; fino ad allora di’ alla persona che la copertura arriva a breve, non che manca.'
const REACH_MISSING_NOTE =
  'Copertura null: Meta non la dà per questo periodo (Instagram al massimo 30 giorni, Pagine 93, e non per il giorno in corso) oppure la lettura non è riuscita. Dillo alla persona come «non disponibile».'

const notesOf = (
  dto: Pick<ClientInsightsDto, 'platformDays' | 'accounts'> & {
    all?: { partialFrom: string | null }
  },
  /** the reach of the period: asked to Meta now, not asked, or not shown (the top posts) */
  totals: 'asked' | 'none' | 'not_shown',
) => {
  const reachMissing = dto.accounts.some(
    (a) =>
      a.status === 'ok' &&
      (a.summary.numbers.reach.value === null || a.summary.numbers.reach.previous === null),
  )
  const instagram = dto.accounts.some((a) => a.platform === 'instagram')
  return [
    META_NUMBERS_NOTE,
    ...(dto.platformDays ? [FACEBOOK_DAYS_NOTE] : []),
    ...(instagram ? [INSTAGRAM_VIEWS_NOTE] : []),
    ...(instagram && totals !== 'not_shown' ? [CONTACT_TAPS_NOTE] : []),
    ...(totals === 'asked'
      ? [TOTALS_ASKED_NOTE]
      : totals === 'none' && reachMissing
        ? [REACH_MISSING_NOTE]
        : []),
    ...(dto.all?.partialFrom
      ? [
          `Periodo parziale: per almeno un account Feedway ha i giorni solo dal ${dto.all.partialFrom} (partialFrom di ogni account). Le somme dei giorni non sono del periodo intero.`,
        ]
      : []),
  ]
}

const statisticsUrl = (services: McpServices, call: AgentCall, slug: string) =>
  panelLink(services, call, `spazi/${slug}/statistiche`)

export const getInsightsTool = defineMcpTool({
  name: 'get_insights',
  title: 'Leggi le statistiche di un cliente',
  description: [
    'Le statistiche dei profili Instagram e delle Pagine Facebook di un cliente in un periodo:',
    'follower, visualizzazioni, copertura, interazioni, visite al profilo e tocchi sui contatti, con la',
    'variazione sul periodo prima lungo uguale, le interazioni per tipo, i post per tipo e le',
    'serie giornaliere. Periodo: last_28 se manca, oppure from e to. Esempio: «come è andato',
    'Forno Luce a novembre?» → period last_month. I numeri sono di Meta e possono arrivare con 48',
    'ore di ritardo: dillo alla persona. La copertura non si somma tra account o giorni. Per i',
    'post migliori usa get_top_posts.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    ...periodFields,
    accountIds: accountIdsField,
  }),
  output: z.strictObject({
    client: clientSchema,
    period: spanSchema,
    previous: spanSchema,
    firstDay: z.string().nullable().describe('Il primo giorno che Feedway ha per questi account.'),
    accounts: z.array(accountSchema),
    all: z
      .strictObject({
        followers: numberSchema,
        interactions: numberSchema,
        posts: numberSchema,
      })
      .describe('Somma degli account: solo ciò che si può sommare.'),
    notes: z.array(z.string()),
    panelUrl: z.string(),
  }),
  view: { app: 'insights', data: () => Promise.resolve({}) },
  async run({ call, services }, input) {
    const client = await clientOf(services, call, input.clientId)
    const { dto, totalsAsked } = await readInsights(services, call, {
      workspaceId: client.id,
      period: periodOf(input),
      ...(input.accountIds ? { accountIds: input.accountIds } : {}),
    })
    const zone = call.organization.timeZone
    return {
      client: { clientId: client.id, name: client.name },
      period: dto.period,
      previous: dto.previous,
      firstDay: dto.firstDay,
      accounts: dto.accounts.map((a) => ({
        accountId: a.id,
        platform: a.platform,
        name: a.name,
        username: a.username,
        status: a.status,
        statusText: ACCOUNT_STATUS_WORDS[a.status],
        readAt: momentOrNull(a.readAt, zone),
        refreshAfter: momentOrNull(a.refreshAfter, zone),
        fewFollowers: a.fewFollowers,
        partialFrom: a.summary.partialFrom,
        numbers: Object.fromEntries(
          ACCOUNT_NUMBERS.map((k) => [k, numberOf(a.summary.numbers[k])]),
        ) as Record<(typeof ACCOUNT_NUMBERS)[number], NumberWithChange>,
        followersGained: a.summary.followersGained,
        interactions: Object.fromEntries(
          INTERACTION_KINDS.map((k) => [k, numberOf(a.summary.interactions[k])]),
        ) as Record<(typeof INTERACTION_KINDS)[number], NumberWithChange>,
        posts: numberOf(a.summary.posts),
        stories: a.summary.stories,
        byType: a.summary.byType,
        series: a.summary.series,
      })),
      all: {
        followers: numberOf(dto.all.followers),
        interactions: numberOf(dto.all.interactions),
        posts: numberOf(dto.all.posts),
      },
      notes: notesOf(dto, totalsAsked ? 'asked' : 'none'),
      panelUrl: statisticsUrl(services, call, client.slug),
    }
  },
})

export const getTopPostsTool = defineMcpTool({
  name: 'get_top_posts',
  title: 'Trova i post migliori di un cliente',
  description: [
    'I post migliori di un cliente in un periodo (anche quelli pubblicati fuori da Feedway e le',
    'storie), ordinati per interazioni (se manca), visualizzazioni o copertura. Periodo:',
    'last_28 se manca, oppure from e to. Ogni post ha statsId per get_post_insights e',
    'refresh_insights; postId e panelUrl se è nato in Feedway. I numeri sono di Meta.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    ...periodFields,
    accountIds: accountIdsField,
    order: z.enum(TOP_POSTS_ORDERS).optional(),
    limit: z.number().int().min(1).max(TOP_POSTS_MAX).optional().describe('Quanti, 5 se manca.'),
  }),
  output: z.strictObject({
    client: clientSchema,
    period: spanSchema,
    order: z.enum(TOP_POSTS_ORDERS),
    posts: z.array(statsPostSchema),
    notes: z.array(z.string()),
    panelUrl: z.string(),
  }),
  async run({ call, services }, input) {
    const client = await clientOf(services, call, input.clientId)
    const order = input.order ?? 'interactions'
    const dto = await getClientInsights(services, call.actor, {
      workspaceId: client.id,
      period: periodOf(input),
      order,
      ...(input.accountIds ? { accountIds: input.accountIds } : {}),
    })
    return {
      client: { clientId: client.id, name: client.name },
      period: dto.period,
      order,
      posts: dto.topPosts
        .slice(0, input.limit ?? 5)
        .map((p) => topPostOf(services, call, client.slug, p)),
      notes: notesOf(dto, 'not_shown'),
      panelUrl: statisticsUrl(services, call, client.slug),
    }
  },
})

const targetOf = (call: AgentCall, t: PostInsightsTargetView) => ({
  statsId: t.id,
  accountId: t.accountId,
  platform: t.platform,
  kind: t.kind,
  readAt: momentOrNull(t.readAt, call.organization.timeZone),
  refreshAfter: momentOrNull(t.refreshAfter, call.organization.timeZone),
  numbers: numbersOf(t.numbers),
})

export const getPostInsightsTool = defineMcpTool({
  name: 'get_post_insights',
  title: 'Leggi le statistiche di un post',
  description: [
    'I numeri di un post: di Feedway con postId (uno per ogni account dove è uscito), oppure di',
    'qualunque post dell’account, anche pubblicato fuori da Feedway, con statsId da',
    'get_top_posts. Passa uno solo dei due. I numeri sono di Meta e arrivano nei giorni dopo',
    'l’uscita; per leggerli adesso usa refresh_insights con statsId.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    postId: idInput('del post di Feedway').optional(),
    statsId: idInput('delle statistiche del post (da get_top_posts)').optional(),
  }),
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        statsId: z.string(),
        accountId: z.string(),
        platform: z.enum(['instagram', 'facebook']),
        kind: z.string(),
        readAt: momentSchema.nullable(),
        refreshAfter: momentSchema.nullable(),
        publishedAt: momentSchema.nullable(),
        permalink: z.string().nullable(),
        title: personText().nullable(),
        postId: z.string().nullable(),
        numbers: postNumbersSchema,
      }),
    ),
    notes: z.array(z.string()),
    panelUrl: z.string(),
  }),
  async run({ call, services }, input) {
    if ((input.postId === undefined) === (input.statsId === undefined))
      throw new DomainError('VALIDATION', 'Passa postId oppure statsId, uno solo', {
        reason: 'post_or_stats',
      })
    const client = await clientOf(services, call, input.clientId)
    const zone = call.organization.timeZone
    if (input.postId !== undefined) {
      const { items } = await getPostInsights(services, call.actor, {
        workspaceId: client.id,
        postId: input.postId,
      })
      return {
        items: items.map((t) => ({
          ...targetOf(call, t),
          publishedAt: null,
          permalink: null,
          title: null,
          postId: input.postId ?? null,
        })),
        notes: [META_NUMBERS_NOTE],
        panelUrl: panelLink(services, call, `spazi/${client.slug}/post/${input.postId}`),
      }
    }
    const post = await getStatsPostInsights(services, call.actor, {
      workspaceId: client.id,
      statsId: input.statsId ?? '',
    })
    return {
      items: [
        {
          ...targetOf(call, post),
          publishedAt: momentOrNull(post.publishedAt, zone),
          permalink: post.permalink,
          title: post.title,
          postId: post.postId,
        },
      ],
      notes: [META_NUMBERS_NOTE],
      panelUrl: post.postId
        ? panelLink(services, call, `spazi/${client.slug}/post/${post.postId}`)
        : statisticsUrl(services, call, client.slug),
    }
  },
})

export const refreshInsightsTool = defineMcpTool({
  name: 'refresh_insights',
  title: 'Aggiorna le statistiche adesso',
  description: [
    '«Aggiorna ora» del pannello: chiede a Meta i numeri di un cliente (tutti i suoi account) o',
    'di un post (statsId da get_top_posts o get_post_insights) senza aspettare la lettura ogni',
    '6 ore. Si può usare una volta ogni 5 minuti: altrimenti restituisce retryAt, l’ora da cui',
    'riprovare. Se Meta è già molto usato dall’account (sopra il 50%) non chiede nulla, così la',
    'pubblicazione viene prima (status busy). I numeri nuovi arrivano in qualche secondo: poi',
    'rileggili con get_insights o get_post_insights.',
  ].join(' '),
  scope: 'read',
  // like the panel's «Aggiorna ora» with `insights.read`: it changes nothing a person made, only
  // asks Meta's numbers sooner, and a repeat answers `too_soon` (an answer kept for an
  // idempotency key would say «queued» again)
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    statsId: idInput('delle statistiche del post (da get_top_posts)').optional(),
  }),
  output: z.strictObject({
    status: z.enum(['queued', 'too_soon', 'busy']),
    retryAt: momentSchema
      .nullable()
      .describe('Da quando si può aggiornare di nuovo; null con busy: riprova più tardi.'),
    message: z.string(),
  }),
  async run({ call, services, now }, input) {
    const client = await clientOf(services, call, input.clientId)
    const outcome =
      input.statsId === undefined
        ? await refreshClientInsights(services, call.actor, { workspaceId: client.id })
        : await refreshPostInsights(services, call.actor, {
            workspaceId: client.id,
            statsId: input.statsId,
          })
    const zone = call.organization.timeZone
    if (outcome.status === 'too_soon')
      return {
        status: 'too_soon' as const,
        retryAt: momentOrNull(outcome.retryAt, zone),
        message: 'Le statistiche sono state aggiornate da poco: si può riprovare da retryAt.',
      }
    if (outcome.status === 'busy')
      return {
        status: 'busy' as const,
        retryAt: null,
        message:
          'Meta è molto usato da questi account adesso: le statistiche aspettano per non rallentare la pubblicazione. Riprova più tardi.',
      }
    return {
      status: 'queued' as const,
      retryAt: momentOrNull(
        new Date(now.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * 60_000),
        zone,
      ),
      message: 'Aggiornamento chiesto a Meta: i numeri nuovi arrivano in qualche secondo.',
    }
  },
})

/**
 * The CSV a chat result carries (it travels twice, as data and as text): about a year of two
 * accounts. A longer one is cut at a line and downloaded from the panel.
 */
const CSV_MAX_CHARS = 60_000

export const exportInsightsTool = defineMcpTool({
  name: 'export_insights',
  title: 'Esporta le statistiche di un cliente',
  description: [
    'Le statistiche di un cliente da scaricare: il CSV giornaliero (giorno, profilo, numeri; con',
    'il punto e virgola, per Excel e Fogli Google) nel risultato e il link al report PDF del',
    'pannello con le sezioni scelte (numbers, followers, views, interactions, types, best).',
    'Il report si apre con l’accesso a Feedway della persona. Periodo: last_28 se manca, oppure',
    'from e to.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    ...periodFields,
    accountIds: accountIdsField,
    sections: z
      .array(z.enum(INSIGHTS_SECTIONS))
      .min(1)
      .max(INSIGHTS_SECTIONS.length)
      .optional()
      .describe('Le sezioni del report PDF; se manca, quelle scelte l’ultima volta nel pannello.'),
  }),
  output: z.strictObject({
    fileName: z.string(),
    csv: personText().describe(
      'Il CSV: i nomi dei profili sono scritti da persone, le celle che un foglio eseguirebbe hanno un apostrofo davanti.',
    ),
    truncated: z
      .boolean()
      .describe(
        'Il CSV era troppo lungo per la chat: quello intero si scarica da panelUrl, «Esporta».',
      ),
    reportUrl: z.string().describe('Il report PDF, da aprire nel browser con l’accesso a Feedway.'),
    panelUrl: z.string(),
    notes: z.array(z.string()),
  }),
  async run({ call, services }, input) {
    const client = await clientOf(services, call, input.clientId)
    const period = periodOf(input)
    const out = await exportInsightsCsv(services, call.actor, {
      workspaceId: client.id,
      period,
      ...(input.accountIds ? { accountIds: input.accountIds } : {}),
    })
    const query = new URLSearchParams()
    if (period.kind === 'custom') {
      query.set('da', period.from)
      query.set('a', period.to)
    } else query.set('periodo', period.kind)
    // the accounts of the CSV, so the report shows the same (without them it takes the last saved)
    query.set('account', out.accountIds.join(','))
    if (input.sections) query.set('sezioni', input.sections.join(','))
    // without the BOM, which only the spreadsheets of Windows need
    const whole = out.csv.replace(/^\uFEFF/, '')
    const truncated = whole.length > CSV_MAX_CHARS
    let csv = whole
    if (truncated) {
      csv = ''
      for (const line of whole.split('\r\n')) {
        if (csv.length + line.length + 2 > CSV_MAX_CHARS) break
        csv += `${line}\r\n`
      }
    }
    return {
      fileName: out.fileName,
      csv,
      truncated,
      reportUrl: reportLink(services, call, client.slug, query),
      panelUrl: statisticsUrl(services, call, client.slug),
      notes: [META_NUMBERS_NOTE],
    }
  },
})

/** The report's address on the panel: `/stampa/<agency>/<client>/report?…`. */
function reportLink(
  services: McpServices,
  call: AgentCall,
  slug: string,
  query: URLSearchParams,
): string {
  const base = services.panelUrl.href.endsWith('/')
    ? services.panelUrl.href
    : `${services.panelUrl.href}/`
  const path = `stampa/${encodeURIComponent(call.organization.slug)}/${encodeURIComponent(slug)}/report`
  return new URL(`${path}?${query.toString()}`, base).toString()
}

export const insightsTools = [
  getInsightsTool,
  getTopPostsTool,
  getPostInsightsTool,
  refreshInsightsTool,
  exportInsightsTool,
]
