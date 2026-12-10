import type { LocalDate } from '@app/domain'
import type { Tx } from './ports/tx.js'

// What a module adds to the calendar (§7.3, plan 09 P1), apart from `module-definition.ts` so that
// the calendar's reads and the MCP services can name it without the whole module definition.

/**
 * Something a module puts on a day of the calendar besides the posts (§7.3, plan 09 P1): the
 * plan's contents, the tasks of 1.5. The module declares `data` field by field: whatever is in
 * it reaches every person who sees the client in the calendar.
 */
export interface CalendarEntry {
  /** the module's `CalendarEntrySource.id` */
  source: string
  id: string
  workspaceId: string
  localDate: LocalDate
  /** `HH:MM`; null for a whole day */
  localTime: string | null
  title: string
  /** what the panel draws: 'plan' for the dashed cards */
  kind: string
  data: Record<string, unknown>
}

/** Where the calendar asks a module for its entries; inside `uow.run({ organizationId, userId })`. */
export interface CalendarEntrySource {
  /** 'plan' */
  id: string
  /**
   * The entries of these clients (all visible to the person) in the days `[from, to]`; `now`
   * and the agency's `timeZone` for what the entry says of time (the plan's «In ritardo»).
   */
  entries(
    tx: Tx,
    query: {
      organizationId: string
      workspaceIds: readonly string[]
      from: LocalDate
      to: LocalDate
      timeZone: string
      now: Date
    },
  ): Promise<CalendarEntry[]>
  /** The posts the module marks («dal piano»), looked up by post, not by day. */
  markedPostIds?(
    tx: Tx,
    query: { organizationId: string; postIds: readonly string[] },
  ): Promise<ReadonlySet<string>>
  /**
   * The name the module gives a post it marks, for a post that has no text yet: the title of the
   * plan's content its draft was prepared from (prova 0.19.0, 2.2.2). The first source wins.
   */
  markTitles?(
    tx: Tx,
    query: { organizationId: string; postIds: readonly string[] },
  ): Promise<ReadonlyMap<string, string>>
}

/** What the calendar needs of a module: its name (on or off for the agency) and its entries. */
export interface CalendarModule {
  name: string
  calendarEntries?: CalendarEntrySource
}
