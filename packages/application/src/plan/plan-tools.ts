import {
  PLAN_ITEM_TYPES,
  PLAN_TITLE_MAX_LENGTH,
  zonedToInstant,
  type PlanItemState,
} from '@app/domain'
import { z } from 'zod'
import type { AgentCall, McpServices } from '../mcp-tool.js'
import { defineMcpTool } from '../mcp-tool.js'
import {
  idInput,
  localDateInput,
  momentOf,
  momentSchema,
  panelLink,
  personText,
} from '../mcp-output.js'
import {
  PLAN_IMPORT_MAX_ROWS,
  PLAN_ROW_PROBLEMS,
  confirmPlanImport,
  previewPlanImport,
} from './import.js'
import {
  createPlanItem,
  listPlan,
  movePlanItem,
  preparePlanItem,
  removePlanItem,
  updatePlanItem,
  type PlanItemDto,
} from './items.js'

// The editorial plan from a chat (spec agenti e MCP §6.5, plan 10 Task M7): read it, paste a
// calendar in it after a preview the person sees, change one content at a time, prepare the
// posts. Each tool calls the use case of the panel; the module off for the agency lists none.

const clientId = idInput('del cliente (da find_client o list_clients)')
const itemId = idInput('del contenuto del piano (da list_plan)')
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .describe('Un’ora HH:MM nel fuso dell’agenzia; null o assente: tutto il giorno.')
const type = z
  .enum(PLAN_ITEM_TYPES)
  .describe('photo (foto), carousel (carosello), reel, story (storia).')
const title = z
  .string()
  .min(1)
  .max(PLAN_TITLE_MAX_LENGTH)
  .describe(`Il titolo breve del contenuto (fino a ${String(PLAN_TITLE_MAX_LENGTH)} caratteri).`)
const note = z
  .string()
  .max(4_000)
  .describe('Una nota per chi lo prepara: idea, testo, riferimenti.')
const version = z
  .number()
  .int()
  .min(1)
  .describe('La versione letta del contenuto (campo version): se è cambiato, CONFLICT.')

const STATES: readonly PlanItemState[] = ['to_prepare', 'due_soon', 'late', 'prepared']

const itemSchema = z.strictObject({
  itemId: z.string(),
  clientId: z.string(),
  localDate: z.string(),
  localTime: z.string().nullable(),
  when: z.string().describe('Il giorno (e l’ora) scritti per esteso, da ripetere così.'),
  type: z.enum(PLAN_ITEM_TYPES),
  title: personText(),
  note: personText(),
  state: z.string().describe(`Uno di: ${STATES.join(', ')}.`),
  postId: z
    .string()
    .nullable()
    .describe('Il post preparato da questo contenuto; null: da preparare.'),
  version: z.number(),
})

/** «giovedì 3 dicembre 2026» or «giovedì 3 dicembre 2026, 18:00, ora di Roma». */
function whenText(localDate: string, localTime: string | null, timeZone: string): string {
  const at = zonedToInstant(localDate, localTime ?? '12:00', timeZone).instant
  const text = momentOf(at, timeZone).text
  return localTime === null ? `${text.split(',')[0] ?? localDate}, tutto il giorno` : text
}

const itemOut = (item: PlanItemDto, timeZone: string) => ({
  itemId: item.id,
  clientId: item.workspaceId,
  localDate: item.localDate,
  localTime: item.localTime,
  when: whenText(item.localDate, item.localTime, timeZone),
  type: item.type,
  title: item.title,
  note: item.note,
  state: item.state,
  postId: item.postId,
  version: item.version,
})

const planLink = (services: McpServices, call: AgentCall) => panelLink(services, call, 'piano')

export const listPlanTool = defineMcpTool({
  name: 'list_plan',
  title: 'Piano editoriale del cliente',
  description: [
    'Le voci del piano editoriale di un cliente in un periodo (al massimo 42 giorni): giorno, tipo,',
    'titolo, nota e stato (to_prepare da preparare, due_soon mancano meno di 36 ore, late in',
    'ritardo, prepared con il post già fatto).',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId, from: localDateInput(), to: localDateInput() }),
  output: z.strictObject({ items: z.array(itemSchema), panelUrl: z.string() }),
  async run({ call, services }, input) {
    const { timeZone, items } = await listPlan(services, call.actor, {
      workspaceId: input.clientId,
      from: input.from,
      to: input.to,
    })
    return { items: items.map((i) => itemOut(i, timeZone)), panelUrl: planLink(services, call) }
  },
})

const rowInput = z.strictObject({
  localDate: z.string().max(20).describe('Il giorno AAAA-MM-GG nel fuso dell’agenzia.'),
  localTime: time.nullable().optional(),
  type: z.string().max(20).describe('photo, carousel, reel o story.'),
  title: z.string().max(200),
  note: z.string().max(4_000).optional(),
})

export const previewPlanImportTool = defineMcpTool({
  name: 'preview_plan_import',
  title: 'Anteprima del piano da importare',
  description: [
    'Controlla le righe di un calendario editoriale (lette da un testo, un PDF o un foglio) prima',
    `di metterle nel piano del cliente: fino a ${String(PLAN_IMPORT_MAX_ROWS)} righe con giorno,`,
    'ora facoltativa, tipo, titolo e nota. Non crea niente: restituisce le righe valide, quelle',
    'con problemi (data passata, tipo sconosciuto, doppioni, già nel piano) e cosa c’è già nel',
    'piano quel giorno, con un previewId valido 30 minuti. Mostra l’anteprima alla persona e,',
    'se dice sì, chiama confirm_plan_import con il previewId.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: false },
  input: z.strictObject({ clientId, rows: z.array(rowInput).min(1).max(PLAN_IMPORT_MAX_ROWS) }),
  output: z.strictObject({
    previewId: z.string(),
    expiresAt: momentSchema,
    ready: z.number().describe('Le righe senza problemi, che la conferma crea.'),
    withProblems: z.number(),
    rows: z.array(
      z.strictObject({
        row: z.number(),
        ok: z.boolean(),
        localDate: z.string(),
        localTime: z.string().nullable(),
        when: z.string().nullable(),
        type: z.string().nullable(),
        title: personText(),
        note: personText(),
        problems: z.array(z.strictObject({ code: z.enum(PLAN_ROW_PROBLEMS), message: z.string() })),
        sameDay: z.array(personText()).describe('I titoli già nel piano quel giorno.'),
      }),
    ),
  }),
  async run({ call, services }, input) {
    const preview = await previewPlanImport(services, call, {
      workspaceId: input.clientId,
      rows: input.rows,
    })
    const dated = (r: (typeof preview.rows)[number]) =>
      r.problems.some((p) => p.code === 'invalid_date' || p.code === 'invalid_time')
        ? null
        : whenText(r.localDate, r.localTime, preview.timeZone)
    return {
      previewId: preview.previewId,
      expiresAt: momentOf(preview.expiresAt, preview.timeZone),
      ready: preview.rows.filter((r) => r.problems.length === 0).length,
      withProblems: preview.rows.filter((r) => r.problems.length > 0).length,
      rows: preview.rows.map((r) => ({
        row: r.row,
        ok: r.problems.length === 0,
        localDate: r.localDate,
        localTime: r.localTime,
        when: dated(r),
        type: r.type,
        title: r.title,
        note: r.note,
        problems: r.problems,
        sameDay: r.sameDay,
      })),
    }
  },
})

export const confirmPlanImportTool = defineMcpTool({
  name: 'confirm_plan_import',
  title: 'Metti le righe nel piano',
  description: [
    'Crea nel piano del cliente le righe di un’anteprima di preview_plan_import, dopo che la',
    'persona l’ha vista e ha detto sì: tutte quelle senza problemi, o solo i numeri di riga dati in',
    '`rows`. Accetta solo un previewId di questa conversazione, non scaduto e non già usato.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: true, idempotent: false },
  input: z.strictObject({
    previewId: idInput('dell’anteprima (da preview_plan_import)'),
    rows: z
      .array(z.number().int().min(1))
      .max(PLAN_IMPORT_MAX_ROWS)
      .optional()
      .describe('I numeri di riga (campo row) da creare; assente: tutte quelle senza problemi.'),
  }),
  output: z.strictObject({
    created: z.number(),
    items: z.array(itemSchema),
    panelUrl: z.string(),
  }),
  async run({ call, services }, input) {
    const { timeZone, items } = await confirmPlanImport(services, call, input)
    return {
      created: items.length,
      items: items.map((i) => itemOut(i, timeZone)),
      panelUrl: planLink(services, call),
    }
  },
})

export const createPlanItemTool = defineMcpTool({
  name: 'create_plan_item',
  title: 'Aggiungi al piano',
  description:
    'Aggiunge un contenuto al piano editoriale di un cliente: giorno, ora facoltativa, tipo, titolo e nota. Per più righe insieme usa preview_plan_import.',
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: false },
  input: z.strictObject({
    clientId,
    localDate: localDateInput(),
    localTime: time.nullable().optional(),
    type,
    title,
    note: note.optional(),
  }),
  output: itemSchema,
  async run({ call, services }, input) {
    const item = await createPlanItem(services, call.actor, {
      workspaceId: input.clientId,
      localDate: input.localDate,
      localTime: input.localTime ?? null,
      type: input.type,
      title: input.title,
      ...(input.note !== undefined && { note: input.note }),
    })
    return itemOut(item, call.organization.timeZone)
  },
})

export const updatePlanItemTool = defineMcpTool({
  name: 'update_plan_item',
  title: 'Modifica un contenuto del piano',
  description:
    'Cambia i campi dati di un contenuto del piano (gli altri restano), con la versione letta.',
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: true },
  input: z.strictObject({
    itemId,
    version,
    type: type.optional(),
    title: title.optional(),
    note: note.optional(),
  }),
  output: itemSchema,
  async run({ call, services }, input) {
    const item = await updatePlanItem(services, call.actor, {
      itemId: input.itemId,
      version: input.version,
      ...(input.type !== undefined && { type: input.type }),
      ...(input.title !== undefined && { title: input.title }),
      ...(input.note !== undefined && { note: input.note }),
    })
    return itemOut(item, call.organization.timeZone)
  },
})

export const movePlanItemTool = defineMcpTool({
  name: 'move_plan_item',
  title: 'Sposta un contenuto del piano',
  description:
    'Sposta un contenuto del piano a un altro giorno (e ora), con la versione letta. Senza localTime l’ora resta; con localTime null si toglie.',
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: true },
  input: z.strictObject({
    itemId,
    version,
    localDate: localDateInput(),
    localTime: time.nullable().optional(),
  }),
  output: itemSchema,
  async run({ call, services }, input) {
    const item = await movePlanItem(services, call.actor, {
      itemId: input.itemId,
      version: input.version,
      localDate: input.localDate,
      // left out, the time stays: «sposta a giovedì» keeps the 9:30
      ...(input.localTime !== undefined && { localTime: input.localTime }),
    })
    return itemOut(item, call.organization.timeZone)
  },
})

export const removePlanItemTool = defineMcpTool({
  name: 'remove_plan_item',
  title: 'Togli dal piano',
  description:
    'Toglie un contenuto dal piano. Il post che ne è nato, se c’è, resta com’è. Chiedi conferma alla persona.',
  scope: 'drafts',
  annotations: { readOnly: false, destructive: true, idempotent: true },
  input: z.strictObject({ itemId }),
  output: z.strictObject({ itemId: z.string(), removed: z.boolean() }),
  async run({ call, services }, input) {
    await removePlanItem(services, call.actor, { itemId: input.itemId })
    return { itemId: input.itemId, removed: true }
  },
})

export const preparePlanItemsTool = defineMcpTool({
  name: 'prepare_plan_items',
  title: 'Prepara i post del piano',
  description: [
    '«Prepara»: ogni contenuto del piano dato diventa una bozza di post con il suo tipo, giorno e',
    'ora (senza ora, la prima fascia libera del giorno). Un contenuto già preparato restituisce il',
    'suo post. Poi completa le bozze con file e testo (update_post_draft) e programmale.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: true },
  input: z.strictObject({ itemIds: z.array(itemId).min(1).max(20) }),
  output: z.strictObject({
    prepared: z.array(
      z.strictObject({
        itemId: z.string(),
        postId: z.string(),
        clientId: z.string(),
        created: z.boolean(),
      }),
    ),
  }),
  async run({ call, services }, input) {
    const prepared = []
    for (const id of new Set(input.itemIds)) {
      const out = await preparePlanItem(services, call.actor, { itemId: id }, call.request)
      prepared.push({
        itemId: id,
        postId: out.postId,
        clientId: out.workspaceId,
        created: out.created,
      })
    }
    return { prepared }
  },
})

export const planTools = [
  listPlanTool,
  previewPlanImportTool,
  confirmPlanImportTool,
  createPlanItemTool,
  updatePlanItemTool,
  movePlanItemTool,
  removePlanItemTool,
  preparePlanItemsTool,
]
