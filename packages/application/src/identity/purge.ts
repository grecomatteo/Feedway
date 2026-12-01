import { pictureFiles } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/**
 * The system scope only (plan 11 Task 3): the files of the photos these people still name,
 * whatever their status.
 */
export async function userAvatarFilesInUse(
  tx: Tx,
  userIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (userIds.length === 0) return new Set()
  const keys = await tx.users.storedAvatarKeysOf(userIds)
  return new Set(keys.flatMap((k) => pictureFiles(k)))
}
