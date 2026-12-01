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
  const files = new Set<string>()
  for (let i = 0; i < userIds.length; i += 1000)
    for (const key of await tx.users.storedAvatarKeysOf(userIds.slice(i, i + 1000)))
      for (const file of pictureFiles(key)) files.add(file)
  return files
}
