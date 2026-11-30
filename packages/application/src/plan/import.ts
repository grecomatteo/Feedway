import { DomainError, instantToZoned, type OrgActor, type PlanItemType } from '@app/domain'
import { savePreview, takePreview } from '../agents/index.js'
import type { AgentCall } from '../mcp-tool.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { Tx } from '../ports/tx.js'
import { checked, openPlan, toDto, type PlanDeps, type PlanItemDto } from './items.js'

// A calendar pasted in a chat becomes the client's plan (spec agenti e MCP §6.5, plan 10 Task
// M7): the agent reads the rows (from a text, a PDF, a sheet), Feedway checks them and keeps the
// preview; the person sees it, and only the rows of that preview are created, in one go. The
// rules are the plan's own (`checked`): nothing new, only the comparison with what is there.

/** Rows of one import: a month of a busy client, several times over. */
export const PLAN_IMPORT_MAX_ROWS = 100

/** What the agent read, one row per content. */
export interface PlanImportRowInput {
  localDate: string
  localTime?: string | null | undefined
  type: string
  title: string
  note?: string | undefined
}

export const PLAN_ROW_PROBLEMS = [
  'invalid_date',
  'invalid_time',
  'invalid_type',
  'invalid_title',
  'invalid_note',
  'date_past',
  'repeated_in_rows',
  'already_in_plan',
] as const
export type PlanRowProblem = (typeof PLAN_ROW_PROBLEMS)[number]

/** A row as checked: normalized, with what is wrong, and what the plan already has that day. */
export interface CheckedPlanRow {
  /** 1 for the first row sent */
  row: number
  localDate: string
  localTime: string | null
  type: PlanItemType | null
  title: string
  note: string
  problems: { code: PlanRowProblem; message: string }[]
  /** the titles already in the plan that day: the person compares */
  sameDay: string[]
}

const FIELD_PROBLEM: Readonly<Record<string, PlanRowProblem>> = {
  localDate: 'invalid_date',
  localTime: 'invalid_time',
  type: 'invalid_type',
  title: 'invalid_title',
  note: 'invalid_note',
}

/** The same title on the same day: what a repeated paste would make twice. */
const sameContent = (title: string) => title.toLocaleLowerCase('it-IT')

function checkRow(input: PlanImportRowInput, row: number): CheckedPlanRow {
  const out: CheckedPlanRow = {
    row,
    localDate: input.localDate,
    localTime: input.localTime ?? null,
    type: null,
    title: input.title,
    note: input.note ?? '',
    problems: [],
    sameDay: [],
  }
  // each field on its own, so a row says every problem at once
  const fields: [keyof PlanImportRowInput, unknown][] = [
    ['localDate', input.localDate],
    ['localTime', input.localTime ?? null],
    ['type', input.type],
    ['title', input.title],
    ['note', input.note ?? ''],
  ]
  for (const [field, value] of fields) {
    try {
      const fine = checked({ [field]: value })
      Object.assign(out, fine)
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== 'VALIDATION') throw error
      out.problems.push({ code: FIELD_PROBLEM[field] ?? 'invalid_title', message: error.message })
    }
  }
  return out
}

/** The rows checked against each other, today, and the client's plan. */
async function checkRows(
  tx: Tx,
  scope: { organizationId: string; workspaceId: string },
  rows: readonly PlanImportRowInput[],
  today: string,
): Promise<CheckedPlanRow[]> {
  const out = rows.map((r, i) => checkRow(r, i + 1))
  const dated = out.filter((r) => !r.problems.some((p) => p.code === 'invalid_date'))
  const days = dated.map((r) => r.localDate).sort()
  const [from, to] = [days[0], days.at(-1)]
  const existing =
    from === undefined || to === undefined
      ? []
      : await tx.plan.listInRange(scope.organizationId, [scope.workspaceId], { from, to })
  const seen = new Set<string>()
  for (const row of out) {
    if (row.problems.some((p) => p.code === 'invalid_date')) continue
    if (row.localDate < today)
      row.problems.push({ code: 'date_past', message: 'Il giorno è già passato' })
    const there = existing.filter((i) => i.localDate === row.localDate)
    row.sameDay = there.map((i) => i.title).slice(0, 5)
    const key = `${row.localDate} ${sameContent(row.title)}`
    if (there.some((i) => sameContent(i.title) === sameContent(row.title)))
      row.problems.push({
        code: 'already_in_plan',
        message: 'Nel piano c’è già un contenuto con questo titolo in questo giorno',
      })
    else if (seen.has(key))
      row.problems.push({
        code: 'repeated_in_rows',
        message: 'La stessa riga compare più volte',
      })
    seen.add(key)
  }
  return out
}

const tooMany = () =>
  new DomainError(
    'VALIDATION',
    `Da 1 a ${String(PLAN_IMPORT_MAX_ROWS)} righe per volta: dividi il calendario`,
    { field: 'rows' },
  )

/**
 * «Anteprima» (read-only for the person, `preview_plan_import`): the rows checked and kept for
 * 30 minutes for the connection that asked. Who may not write the plan learns it now.
 */
export async function previewPlanImport(
  deps: PlanDeps & { ids: IdGenerator },
  call: AgentCall,
  input: { workspaceId: string; rows: readonly PlanImportRowInput[] },
): Promise<{
  previewId: string
  expiresAt: Date
  timeZone: string
  rows: CheckedPlanRow[]
}> {
  if (input.rows.length === 0 || input.rows.length > PLAN_IMPORT_MAX_ROWS) throw tooMany()
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: call.organization.id, userId: call.person.id },
    async (tx) => {
      const { scope, timeZone } = await openPlan(tx, call.actor, input.workspaceId, {
        need: 'plan.edit',
        write: false,
      })
      const rows = await checkRows(tx, scope, input.rows, instantToZoned(now, timeZone).localDate)
      const saved = await savePreview(tx, call, {
        id: deps.ids.newId(),
        kind: 'plan',
        workspaceId: scope.workspaceId,
        rows,
        now,
      })
      return { ...saved, timeZone, rows }
    },
  )
}

/**
 * «Conferma» (`confirm_plan_import`): the rows of the preview, all those without problems or the
 * ones named, created in one transaction with the preview marked used. They are checked again:
 * a day that passed or a content added meanwhile asks for a new preview, nothing half done.
 */
export async function confirmPlanImport(
  deps: PlanDeps & { ids: IdGenerator },
  call: AgentCall,
  input: { previewId: string; rows?: readonly number[] | undefined },
): Promise<{ workspaceId: string; timeZone: string; items: PlanItemDto[] }> {
  const now = deps.clock.now()
  const actor: OrgActor = call.actor
  return deps.uow.run(
    { organizationId: call.organization.id, userId: call.person.id },
    async (tx) => {
      const preview = await takePreview(tx, call, { previewId: input.previewId, kind: 'plan', now })
      const { current, scope, timeZone } = await openPlan(tx, actor, preview.workspaceId, {
        need: 'plan.edit',
        write: true,
      })
      const saved = preview.rows as CheckedPlanRow[]
      const wanted =
        input.rows === undefined
          ? saved.filter((r) => r.problems.length === 0)
          : [...new Set(input.rows)].map((n) => {
              const row = saved.find((r) => r.row === n)
              if (!row)
                throw new DomainError('VALIDATION', `La riga ${String(n)} non è nell’anteprima`, {
                  field: 'rows',
                })
              if (row.problems.length > 0)
                throw new DomainError(
                  'VALIDATION',
                  `La riga ${String(n)} ha dei problemi: correggila e rifai l’anteprima`,
                  { field: 'rows' },
                )
              return row
            })
      if (wanted.length === 0)
        throw new DomainError('VALIDATION', 'Nessuna riga senza problemi da creare', {
          field: 'rows',
        })
      const again = await checkRows(
        tx,
        scope,
        wanted.map((r) => ({ ...r, type: r.type ?? '' })),
        instantToZoned(now, timeZone).localDate,
      )
      const changed = again.find((r) => r.problems.length > 0)
      if (changed)
        throw new DomainError(
          'CONFLICT',
          `Dall’anteprima è cambiato qualcosa («${changed.title}»: ${changed.problems[0]?.message ?? ''}): rifai l’anteprima`,
          { reason: 'plan_changed_since_preview' },
        )
      const items: PlanItemDto[] = []
      for (const row of wanted) {
        const item = await tx.plan.create({
          id: deps.ids.newId(),
          ...scope,
          localDate: row.localDate,
          localTime: row.localTime,
          type: row.type ?? 'photo',
          title: row.title,
          note: row.note,
          createdBy: current.userId,
        })
        items.push(toDto(item, null, now, timeZone))
      }
      return { workspaceId: scope.workspaceId, timeZone, items }
    },
  )
}
