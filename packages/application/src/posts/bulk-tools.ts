import { BULK_DRAFT_REASONS, BULK_MAX_ROWS, BULK_STATUSES, zonedToInstant } from '@app/domain'
import { z } from 'zod'
import { agentPostRoom } from '../agents/index.js'
import { defineMcpTool, type McpToolContext } from '../mcp-tool.js'
import { idInput, localDateInput, momentOf, momentSchema, panelLink } from '../mcp-output.js'
import {
  BULK_ROW_PROBLEMS,
  bulkProblemText,
  confirmBulkSchedule,
  previewBulkSchedule,
  type AgentBulkRowInput,
} from './agent-bulk.js'
import {
  checksOf,
  checksSchema,
  clientIdInput,
  clientSlug,
  contentFields,
  localTimeInput,
  postsDeps,
  resolveAccounts,
} from './agent-io.js'
import { getBulkImport, undoBulkImport, type BulkImportDto } from './bulk.js'
import { BULK_VIEW_THUMBNAIL_BUDGET, clientOfView } from './agent-views.js'
import { viewThumbnails } from '../media/index.js'

// Programming in bulk through an agent (spec agenti e MCP §6.6, plan 10 Task M8): «prepara i post
// di dicembre con queste 12 foto sulle fasce libere». The rows are checked and kept as a preview;
// the person sees it, the confirmation starts the import of the panel (tappa 9) with those rows,
// and the worker creates the posts one by one. «Annulla» has the panel's window.

const importIdInput = idInput('della programmazione in blocco (da confirm_bulk_schedule)')

const rowInput = z
  .strictObject({
    type: contentFields.type
      .optional()
      .describe('Il tipo del post; assente: dai file (un video è un reel, più file un carosello).'),
    mediaIds: contentFields.mediaIds.min(1),
    caption: contentFields.caption.optional(),
    captionByPlatform: contentFields.captionByPlatform.optional(),
    accounts: contentFields.accounts
      .optional()
      .describe('Gli account di questa riga, se diversi da quelli comuni (`accounts` in cima).'),
    allAccounts: contentFields.allAccounts.optional(),
    localDate: localDateInput()
      .optional()
      .describe('Il giorno; assente con localTime: la prossima fascia libera del cliente.'),
    localTime: localTimeInput().optional(),
    labelIds: contentFields.labelIds.optional(),
    shareToFeed: contentFields.shareToFeed.optional(),
    choices: contentFields.choices.optional(),
  })
  .refine((r) => (r.localDate === undefined) === (r.localTime === undefined), {
    error: 'Indica giorno e ora insieme, o nessuno dei due per una fascia libera',
    path: ['localTime'],
  })
type RowInput = z.output<typeof rowInput>

/** The accounts of every row as ids, each list of names resolved once. */
async function accountsOfRows(
  ctx: McpToolContext,
  clientId: string,
  common: { accounts?: string[] | undefined; allAccounts?: boolean | undefined },
  rows: readonly RowInput[],
): Promise<string[][]> {
  const resolved = new Map<string, string[]>()
  const out: string[][] = []
  for (const row of rows) {
    const own = row.accounts !== undefined || row.allAccounts === true
    const wanted = own ? { accounts: row.accounts, allAccounts: row.allAccounts } : common
    const key = JSON.stringify([wanted.allAccounts === true, wanted.accounts ?? []])
    let ids = resolved.get(key)
    if (ids === undefined) {
      ids = (await resolveAccounts(ctx.services, ctx.call, clientId, wanted)) ?? []
      resolved.set(key, ids)
    }
    out.push(ids)
  }
  return out
}

function rowOf(row: RowInput, accountIds: string[]): AgentBulkRowInput {
  const caption =
    row.caption === undefined && row.captionByPlatform === undefined
      ? undefined
      : {
          common: row.caption ?? '',
          ...(row.captionByPlatform?.instagram !== undefined && {
            instagram: row.captionByPlatform.instagram,
          }),
          ...(row.captionByPlatform?.facebook !== undefined && {
            facebook: row.captionByPlatform.facebook,
          }),
        }
  return {
    type: row.type,
    mediaIds: row.mediaIds,
    caption,
    accountIds,
    when:
      row.localDate !== undefined && row.localTime !== undefined
        ? { localDate: row.localDate, localTime: row.localTime }
        : null,
    labelIds: row.labelIds,
    shareToFeed: row.shareToFeed,
    choices: row.choices,
  }
}

export const previewBulkScheduleTool = defineMcpTool({
  name: 'preview_bulk_schedule',
  title: 'Anteprima della programmazione in blocco',
  description: [
    `Prepara fino a ${String(BULK_MAX_ROWS)} post di un cliente in una volta, come «Programma in`,
    'blocco» del pannello: una riga per post, con i file, il testo e, se c’è, giorno e ora. Le righe',
    'senza giorno e ora prendono le prossime fasce libere del cliente (dopo `after`, se lo dai). Gli',
    'account comuni vanno in `accounts` o `allAccounts`; una riga può indicarne di suoi. Non crea',
    'niente: restituisce ogni riga con la data scelta e i controlli (ready: si programma; draft: un',
    'controllo blocca e resterà bozza; problem: non si crea), con un previewId valido 30 minuti.',
    'Mostra l’anteprima alla persona e, se dice sì, chiama confirm_bulk_schedule. È lo strumento',
    'giusto ogni volta che la persona chiede due o più post insieme: non creare prima le bozze una',
    'per una con create_post_draft.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: false },
  input: z.strictObject({
    clientId: clientIdInput,
    accounts: contentFields.accounts.optional(),
    allAccounts: contentFields.allAccounts.optional(),
    after: localDateInput()
      .optional()
      .describe('Le fasce libere a partire da questo giorno (per esempio il 1° dicembre).'),
    rows: z.array(rowInput).min(1).max(BULK_MAX_ROWS),
  }),
  output: z.strictObject({
    previewId: z.string(),
    expiresAt: momentSchema,
    ready: z.number().describe('Le righe che la conferma programma.'),
    drafts: z.number().describe('Le righe che la conferma crea come bozze: un controllo blocca.'),
    withProblems: z.number().describe('Le righe che non si possono creare.'),
    agentPostsLeftToday: z
      .number()
      .describe('Quanti post gli agenti possono ancora programmare oggi in questa agenzia.'),
    rows: z.array(
      z.strictObject({
        row: z.number(),
        status: z.enum(['ready', 'draft', 'problem']),
        type: z.string(),
        localDate: z.string().nullable(),
        localTime: z.string().nullable(),
        when: z.string().nullable(),
        freeSlot: z
          .boolean()
          .describe('true: giorno e ora sono una fascia libera scelta da Feedway.'),
        problems: z.array(z.strictObject({ code: z.enum(BULK_ROW_PROBLEMS), message: z.string() })),
        checks: checksSchema.nullable(),
      }),
    ),
  }),
  view: {
    app: 'bulk',
    async data(ctx, out, input) {
      const client = await clientOfView(ctx, input.clientId)
      const platforms = new Map(client.accounts.map((a) => [a.id, a.platform]))
      const accountIds = await accountsOfRows(ctx, input.clientId, input, input.rows)
      const thumbnails = await viewThumbnails(
        ctx.services,
        ctx.call.actor,
        input.clientId,
        input.rows.flatMap((r) => r.mediaIds.slice(0, 1)),
        BULK_VIEW_THUMBNAIL_BUDGET,
      )
      return {
        client: { id: input.clientId, name: client.name },
        rows: out.rows.map((r) => {
          const row = input.rows[r.row - 1]
          const first = row?.mediaIds[0]
          return {
            row: r.row,
            caption:
              row?.caption ??
              row?.captionByPlatform?.instagram ??
              row?.captionByPlatform?.facebook ??
              '',
            mediaCount: row?.mediaIds.length ?? 0,
            thumbnail: first === undefined ? null : (thumbnails[first] ?? null),
            platforms: [
              ...new Set((accountIds[r.row - 1] ?? []).flatMap((id) => platforms.get(id) ?? [])),
            ],
          }
        }),
        can: { schedule: ctx.call.scopes.includes('schedule') },
      }
    },
  },
  async run(ctx, input) {
    const accountIds = await accountsOfRows(ctx, input.clientId, input, input.rows)
    const preview = await previewBulkSchedule(postsDeps(ctx.services), ctx.call, {
      workspaceId: input.clientId,
      rows: input.rows.map((r, i) => rowOf(r, accountIds[i] ?? [])),
      after: input.after,
    })
    const room = await ctx.services.uow.run(
      { organizationId: ctx.call.organization.id, userId: ctx.call.person.id },
      (tx) => agentPostRoom(tx, ctx.call.organization, ctx.services.clock.now()),
    )
    const count = (status: string) => preview.rows.filter((r) => r.status === status).length
    return {
      previewId: preview.previewId,
      expiresAt: momentOf(preview.expiresAt, preview.timeZone),
      ready: count('ready'),
      drafts: count('draft'),
      withProblems: count('problem'),
      agentPostsLeftToday: room.left,
      rows: preview.rows.map((r) => {
        const when = r.input.when
        return {
          row: r.row,
          status: r.status,
          type: r.input.type,
          localDate: when?.localDate ?? null,
          localTime: when?.localTime ?? null,
          when:
            when === null
              ? null
              : momentOf(
                  zonedToInstant(when.localDate, when.localTime, preview.timeZone).instant,
                  preview.timeZone,
                ).text,
          freeSlot: input.rows[r.row - 1]?.localDate === undefined && when !== null,
          problems: r.problems.map((code) => ({ code, message: bulkProblemText(code) })),
          checks: r.report ? checksOf(r.report, ctx.services.translate) : null,
        }
      }),
    }
  },
})

const outcomeSchema = z.strictObject({
  row: z.number(),
  status: z
    .enum(['to_do', 'scheduled', 'draft', 'failed'])
    .describe('to_do: non ancora fatta; failed: la riga non ha creato niente.'),
  postId: z.string().nullable(),
  reason: z
    .enum(BULK_DRAFT_REASONS)
    .nullable()
    .describe('Per una bozza: perché non è stata programmata.'),
  codes: z.array(z.string()).describe('Per una bozza: i codici dei controlli che bloccano.'),
  undo: z
    .enum(['removed', 'kept'])
    .nullable()
    .describe(
      'Dopo l’annullamento: removed, eliminato; kept, tenuto perché cambiato nel frattempo.',
    ),
})

const importSchema = z.strictObject({
  importId: z.string(),
  clientId: z.string(),
  status: z
    .enum(BULK_STATUSES)
    .describe('pending e running: Feedway sta creando i post; done: finito; undone: annullato.'),
  total: z.number(),
  done: z.number(),
  summary: z.strictObject({
    scheduled: z.number(),
    drafts: z.number(),
    failed: z.number(),
    removed: z.number(),
    kept: z.number(),
  }),
  rows: z.array(outcomeSchema),
  undoUntil: momentSchema
    .nullable()
    .describe('Fino a quando si può annullare con undo_bulk_import; null: non si può.'),
  panelUrl: z.string().describe('Il calendario del cliente nel pannello.'),
})

async function importOut(ctx: McpToolContext, dto: BulkImportDto) {
  const { timeZone } = ctx.call.organization
  const slug = await clientSlug(ctx.services, ctx.call, dto.workspaceId)
  return {
    importId: dto.id,
    clientId: dto.workspaceId,
    status: dto.status,
    total: dto.total,
    done: dto.done,
    summary: dto.summary,
    rows: dto.rows.map((o, i) => ({
      row: i + 1,
      status: o === null ? ('to_do' as const) : o.status,
      postId: o !== null && o.status !== 'failed' ? o.postId : null,
      reason: o?.status === 'draft' ? o.reason : null,
      codes: o?.status === 'draft' ? o.codes : [],
      undo: o !== null && o.status !== 'failed' ? (o.undo ?? null) : null,
    })),
    undoUntil: dto.undoUntil === null ? null : momentOf(dto.undoUntil, timeZone),
    panelUrl: panelLink(ctx.services, ctx.call, `spazi/${slug}/calendario`),
  }
}

export const confirmBulkScheduleTool = defineMcpTool({
  name: 'confirm_bulk_schedule',
  title: 'Programma in blocco',
  description: [
    'Programma le righe di un’anteprima di preview_bulk_schedule, dopo che la persona l’ha vista e',
    'ha detto sì: tutte quelle che si possono creare, o solo i numeri di riga dati in `rows`. Le',
    'righe ready vengono programmate, quelle draft restano bozze. Feedway crea i post in pochi',
    'secondi: segui l’avanzamento con get_bulk_import. Accetta solo un previewId di questa',
    'conversazione, non scaduto e non già usato; conta nel massimo di post al giorno degli agenti.',
    'Crea post nuovi dai file dell’anteprima e non riusa bozze già create: se le bozze ci sono già,',
    'programmale con schedule_post, altrimenti resterebbero doppioni. La risposta dà l’importId:',
    'tienilo, serve a undo_bulk_import se la persona chiede di annullare.',
  ].join(' '),
  scope: 'schedule',
  annotations: { readOnly: false, destructive: true, idempotent: false },
  input: z.strictObject({
    previewId: idInput('dell’anteprima (da preview_bulk_schedule)'),
    rows: z
      .array(z.number().int().min(1))
      .max(BULK_MAX_ROWS)
      .optional()
      .describe(
        'I numeri di riga (campo row) da programmare; assente: tutte quelle senza problemi.',
      ),
  }),
  output: importSchema,
  async run(ctx, input) {
    const dto = await confirmBulkSchedule(postsDeps(ctx.services), ctx.call, input)
    return importOut(ctx, dto)
  },
})

export const getBulkImportTool = defineMcpTool({
  name: 'get_bulk_import',
  title: 'Stato della programmazione in blocco',
  description: [
    'Legge come va una programmazione in blocco avviata da questa persona: riga per riga il post',
    'creato (programmato o bozza, con il perché) e fino a quando si può annullare.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: clientIdInput, importId: importIdInput }),
  output: importSchema,
  async run(ctx, input) {
    const dto = await getBulkImport(ctx.services, ctx.call.actor, {
      workspaceId: input.clientId,
      importId: input.importId,
    })
    return importOut(ctx, dto)
  },
})

export const undoBulkImportTool = defineMcpTool({
  name: 'undo_bulk_import',
  title: 'Annulla la programmazione in blocco',
  description: [
    'Annulla una programmazione in blocco appena finita, come «Annulla» del pannello: elimina i',
    'post creati, tranne quelli che qualcuno ha cambiato nel frattempo. Si può solo per pochi',
    'secondi dopo la fine (undoUntil di get_bulk_import); dopo, i post si annullano uno per uno',
    'con cancel_post o delete_draft. Chiedi conferma alla persona prima.',
  ].join(' '),
  scope: 'schedule',
  annotations: { readOnly: false, destructive: true, idempotent: true },
  input: z.strictObject({ clientId: clientIdInput, importId: importIdInput }),
  output: importSchema,
  async run(ctx, input) {
    const dto = await undoBulkImport(
      ctx.services,
      ctx.call.actor,
      { workspaceId: input.clientId, importId: input.importId },
      ctx.call.request,
    )
    return importOut(ctx, dto)
  },
})

export const bulkTools = [
  previewBulkScheduleTool,
  confirmBulkScheduleTool,
  getBulkImportTool,
  undoBulkImportTool,
] as const
