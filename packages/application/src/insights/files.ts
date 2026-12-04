import type { Tx } from '../ports/tx.js'

/**
 * The thumbnails' keys the agency's posts still name for these accounts (the night's clean-up,
 * plan 11 Task 3): a file under `org/<id>/insights/<accountId>/` that is not here has no row.
 */
export async function insightsThumbnailFilesInUse(
  tx: Tx,
  organizationId: string,
  accountIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (accountIds.length === 0) return new Set()
  return new Set(await tx.insights.thumbnailKeysOf(organizationId, accountIds))
}
