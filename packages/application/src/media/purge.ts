import { MAINTENANCE_BATCH, maintenanceCutoffs } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/** The agency's upload links expired a week ago (plan 11 Task 3). */
export function purgeExpiredUploadLinks(
  tx: Tx,
  organizationId: string,
  now: Date,
): Promise<number> {
  return tx.uploadLinks.purgeExpired(
    organizationId,
    maintenanceCutoffs(now).uploadLinksBefore,
    MAINTENANCE_BATCH,
  )
}

/**
 * The stored keys the agency's rows still name for these files (plan 11 Task 3): a key under
 * `org/<id>/media/<mediaId>/` that is not here has no row.
 */
export async function mediaKeysInUse(
  tx: Tx,
  organizationId: string,
  mediaIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const keys = new Set<string>()
  // a library has thousands of files: a query per thousand ids
  for (let i = 0; i < mediaIds.length; i += 1000)
    for (const key of await tx.media.storedKeysOf(organizationId, mediaIds.slice(i, i + 1000)))
      keys.add(key)
  return keys
}
