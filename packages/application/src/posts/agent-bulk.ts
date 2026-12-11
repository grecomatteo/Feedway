import {
  BULK_MAX_ROWS,
  DISTRIBUTE_HORIZON_DAYS,
  DomainError,
  distributeOnSlots,
  instantToZoned,
  storedTimeZone,
  suggestType,
  zonedToInstant,
  type PostType,
  type RuleChoice,
  type RuleReport,
} from '@app/domain'
import { getAccountsForRules } from '../accounts/index.js'
import { assertAgentPostRoom, savePreview, takePreview } from '../agents/index.js'
import { isUuid } from '../identity/index.js'
import type { AgentCall } from '../mcp-tool.js'
import { getMediaForPosts } from '../media/index.js'
import type { BulkRowInput } from '../ports/bulk-imports.js'
import type { Tx } from '../ports/tx.js'
import { checkPostInTx } from '../rules/index.js'
import { beginBulkImport, cannotImportInBulk, sendBulkImport, type BulkImportDto } from './bulk.js'
import { blockingCodes, mayImportInBulk } from './create-scheduled.js'
import { openPosts, type PostsDeps } from './common.js'

// «Prepara i post di dicembre con queste 12 foto sulle fasce libere» (spec agenti e MCP §6.6,
// plan 10 Task M8): the agent's rows are matched to the client's files and accounts, given the
// free slots when they have no date, and checked one by one as «Programma» would; the preview is
// kept for the connection, and the confirmation starts the import of the panel (`bulk.import`)
// with those rows only. The rules are the panel's: a row whose checks block becomes a draft.

/** A row as the agent sends it, its accounts already ids. */
export interface AgentBulkRowInput {
  type?: PostType | undefined
  mediaIds: readonly string[]
  caption?: { common: string; instagram?: string; facebook?: string } | undefined
  accountIds: readonly string[]
  /** null: the next free slot of the client */
  when: { localDate: string; localTime: string } | null
  labelIds?: readonly string[] | undefined
  shareToFeed?: boolean | undefined
  choices?: readonly RuleChoice[] | undefined
}

export const BULK_ROW_PROBLEMS = [
  'media_not_found',
  'account_not_found',
  'label_not_found',
  'no_type',
  'no_free_slot',
  'no_time_slots',
] as const
export type BulkRowProblem = (typeof BULK_ROW_PROBLEMS)[number]

/** One row as checked and kept: what the confirmation creates, and what the person saw. */
export interface CheckedBulkRow {
  /** 1 for the first row sent */
  row: number
  /** `ready`: scheduled; `draft`: a check blocks, it stays a draft; `problem`: created not at all */
  status: 'ready' | 'draft' | 'problem'
  input: BulkRowInput
  problems: BulkRowProblem[]
  /** the codes of what blocks a draft row (as the panel's table keeps them) */
  codes: string[]
  /** the checks as they came, for the agent's words; not kept */
  report?: RuleReport
}

const PROBLEM_TEXT: Readonly<Record<BulkRowProblem, string>> = {
  media_not_found: 'Un file non è nella libreria del cliente',
  account_not_found: 'Un account non è del cliente',
  label_not_found: 'Un’etichetta non è del cliente',
  no_type: 'Senza file non si capisce il tipo del post',
  no_free_slot: 'Non ci sono più fasce libere: indica giorno e ora',
  no_time_slots: 'Questo cliente non ha fasce orarie: indica giorno e ora',
}
export const bulkProblemText = (code: BulkRowProblem) => PROBLEM_TEXT[code]

const DAY_MS = 86_400_000

/** The client's free slots after `after`, as many as asked, in order (Scelta 7 of plan 09). */
async function freeSlots(
  tx: Tx,
  scope: { organizationId: string; workspaceId: string },
  count: number,
  after: Date,
  timeZone: string,
) {
  if (count === 0) return { hasSlots: true, free: [] }
  const slots = await tx.timeSlots.list(scope)
  if (slots.length === 0) return { hasSlots: false, free: [] }
  const until = new Date(after.getTime() + (DISTRIBUTE_HORIZON_DAYS + 1) * DAY_MS)
  const taken = await tx.timeSlots.scheduledAt(scope, after, until)
  return { hasSlots: true, free: distributeOnSlots(slots, taken, count, after, timeZone) }
}

/**
 * The preview: every row matched and checked inside one transaction that writes only the
 * preview. Who may not schedule in bulk in the client (§10.2: from Publisher) learns it now.
 */
export async function previewBulkSchedule(
  deps: Omit<PostsDeps, 'queue' | 'newPublicToken'>,
  call: AgentCall,
  input: { workspaceId: string; rows: readonly AgentBulkRowInput[]; after?: string | undefined },
): Promise<{ previewId: string; expiresAt: Date; timeZone: string; rows: CheckedBulkRow[] }> {
  if (input.rows.length === 0 || input.rows.length > BULK_MAX_ROWS)
    throw new DomainError('VALIDATION', `Da 1 a ${String(BULK_MAX_ROWS)} post per volta`, {
      field: 'rows',
    })
  const now = deps.clock.now()
  return deps.uow.run(
    { organizationId: call.organization.id, userId: call.person.id },
    async (tx) => {
      const { current, scope } = await openPosts(tx, call.actor, input.workspaceId, {
        write: false,
      })
      if (!mayImportInBulk(current, scope)) throw cannotImportInBulk()
      const organization = await tx.organizations.findById(scope.organizationId)
      const timeZone = storedTimeZone(organization?.settings ?? {})
      const after =
        input.after === undefined
          ? now
          : new Date(
              Math.max(
                zonedToInstant(input.after, '00:00', timeZone).instant.getTime(),
                now.getTime(),
              ),
            )
      const slots = await freeSlots(
        tx,
        scope,
        input.rows.filter((r) => r.when === null).length,
        after,
        timeZone,
      )
      const media = await getMediaForPosts(
        tx,
        scope,
        input.rows.flatMap((r) => r.mediaIds),
      )
      const accounts = await getAccountsForRules(
        tx,
        scope,
        input.rows.flatMap((r) => r.accountIds),
      )
      const labelIds = [...new Set(input.rows.flatMap((r) => r.labelIds ?? []))]
      const labels = await tx.contentSettings.existingLabels(scope, labelIds.filter(isUuid))
      let slot = 0
      const rows: CheckedBulkRow[] = []
      for (const [index, row] of input.rows.entries()) {
        const problems: BulkRowProblem[] = []
        const files = row.mediaIds.map((id) => media.get(id))
        if (files.some((f) => f === undefined || f.status === 'deleted'))
          problems.push('media_not_found')
        if (row.accountIds.some((id) => !accounts.has(id))) problems.push('account_not_found')
        if ((row.labelIds ?? []).some((id) => !labels.has(id))) problems.push('label_not_found')
        const type = row.type ?? suggestType(files.flatMap((f) => (f ? [{ kind: f.kind }] : [])))
        // a missing file says it already: no second problem for the type it would give
        if (type === null && !problems.includes('media_not_found')) problems.push('no_type')
        let when = row.when
        if (when === null) {
          const free = slots.free[slot]
          slot += 1
          if (free) when = { localDate: free.localDate, localTime: free.localTime }
          else problems.push(slots.hasSlots ? 'no_free_slot' : 'no_time_slots')
        }
        const bulkInput: BulkRowInput = {
          type: type ?? 'photo',
          mediaIds: [...row.mediaIds],
          cover: null,
          caption: row.caption ?? { common: '' },
          destinations: row.accountIds.map((accountId) => ({ accountId })),
          when,
          shareToFeed: row.shareToFeed ?? true,
          choices: [...(row.choices ?? [])],
          labelIds: [...(row.labelIds ?? [])],
        }
        if (problems.length > 0 || when === null) {
          rows.push({ row: index + 1, status: 'problem', input: bulkInput, problems, codes: [] })
          continue
        }
        const report = await checkPostInTx(tx, deps, current, {
          workspaceId: scope.workspaceId,
          type: bulkInput.type,
          mediaIds: bulkInput.mediaIds,
          caption: bulkInput.type === 'story' ? { common: '' } : bulkInput.caption,
          destinations: bulkInput.destinations,
          when: { mode: 'at', ...when },
          shareToFeed: bulkInput.shareToFeed,
          choices: bulkInput.choices,
          purpose: 'save',
        })
        rows.push({
          row: index + 1,
          status: report.canSchedule ? 'ready' : 'draft',
          input: bulkInput,
          problems,
          codes: report.canSchedule ? [] : blockingCodes(report),
          report,
        })
      }
      const saved = await savePreview(tx, call, {
        id: deps.ids.newId(),
        kind: 'bulk',
        workspaceId: scope.workspaceId,
        // the checks are not kept: the import runs them again on every row
        rows: rows.map(({ row, status, input, problems, codes }) => ({
          row,
          status,
          input,
          problems,
          codes,
        })),
        now,
      })
      return { ...saved, timeZone, rows }
    },
  )
}

/**
 * The confirmation: the rows of the preview (all those that can be created, or the ones named)
 * kept as an import of the panel, started by the agent; the Owner's daily limit counts the rows
 * that will be scheduled. One transaction with the preview marked used; the job after it.
 */
export async function confirmBulkSchedule(
  deps: PostsDeps,
  call: AgentCall,
  input: { previewId: string; rows?: readonly number[] | undefined },
): Promise<BulkImportDto> {
  const now = deps.clock.now()
  const { actor } = call
  const dto = await deps.uow.run(
    { organizationId: call.organization.id, userId: call.person.id },
    async (tx) => {
      const preview = await takePreview(tx, call, { previewId: input.previewId, kind: 'bulk', now })
      const saved = preview.rows as CheckedBulkRow[]
      const wanted =
        input.rows === undefined
          ? saved.filter((r) => r.status !== 'problem')
          : [...new Set(input.rows)].map((n) => {
              const row = saved.find((r) => r.row === n)
              if (!row)
                throw new DomainError('VALIDATION', `La riga ${String(n)} non è nell’anteprima`, {
                  field: 'rows',
                })
              if (row.status === 'problem')
                throw new DomainError(
                  'VALIDATION',
                  `La riga ${String(n)} ha dei problemi: correggila e rifai l’anteprima`,
                  { field: 'rows' },
                )
              return row
            })
      if (wanted.length === 0)
        throw new DomainError('VALIDATION', 'Nessuna riga da programmare in questa anteprima', {
          field: 'rows',
        })
      // every row may be scheduled: the worker checks the drafts again, and one may pass by then
      await assertAgentPostRoom(tx, call.organization, now, wanted.length)
      return beginBulkImport(tx, deps, actor, {
        workspaceId: preview.workspaceId,
        source: 'agent',
        rows: wanted.map((r) => r.input),
        ...(call.request.agent && { agent: call.request.agent }),
      })
    },
  )
  return sendBulkImport(deps, actor, dto)
}

/** The local day and time of an instant, for the rows the import keeps. */
export const localOf = (at: Date, timeZone: string) => {
  const { localDate, localTime } = instantToZoned(at, timeZone)
  return { localDate, localTime }
}
