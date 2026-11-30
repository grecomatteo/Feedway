import { CLIENT_POST_STATUSES, type PlanItemType } from '@app/domain'
import { getStatuses } from '../posts/index.js'
import type { Tx } from '../ports/tx.js'

// The plan in the client's link (spec §11.10, §11.12 rule 6; plan 10 Task 5): only type,
// title, day and time, never the note. A content stays «In preparazione» until its post is
// scheduled (a draft or a cancelled post leave it there), so it never disappears; once the post
// is scheduled, the post shows in its place.

export interface ClientPlanEntry {
  id: string
  type: PlanItemType
  title: string
  /** `YYYY-MM-DD` in the agency's zone */
  localDate: string
  /** `HH:MM`; null: the whole day */
  localTime: string | null
}

/**
 * The client's contents in the days `[from, to]` whose post is not yet scheduled. Read without a
 * person, inside the caller's transaction scoped to the agency; the caller checks that the
 * module is on.
 */
export async function clientPlanEntries(
  tx: Tx,
  input: { organizationId: string; workspaceId: string; from: string; to: string },
): Promise<ClientPlanEntry[]> {
  const items = await tx.plan.listInRange(input.organizationId, [input.workspaceId], input)
  const statuses = await getStatuses(
    tx,
    input.organizationId,
    items.flatMap((i) => (i.postId ? [i.postId] : [])),
  )
  const shown = new Set<string>(CLIENT_POST_STATUSES)
  return items.flatMap((item) => {
    const status = item.postId ? statuses.get(item.postId) : undefined
    if (status !== undefined && shown.has(status)) return []
    return [
      {
        id: item.id,
        type: item.type,
        title: item.title,
        localDate: item.localDate,
        localTime: item.localTime,
      },
    ]
  })
}

/**
 * Every content of the client in the days `[from, to]`, prepared or not, for the print of the
 * plan (spec §11.12, plan 10 Scelta 10): the plan as the agency shows it to the client, with
 * type, title, day and time, never the note nor whether it is late. Same scope as above.
 */
export async function planPrintEntries(
  tx: Tx,
  input: { organizationId: string; workspaceId: string; from: string; to: string },
): Promise<ClientPlanEntry[]> {
  const items = await tx.plan.listInRange(input.organizationId, [input.workspaceId], input)
  return items.map((item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    localDate: item.localDate,
    localTime: item.localTime,
  }))
}
