import { pictureFiles } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/** The files of the pictures these accounts of the agency still name (plan 11 Task 3). */
export async function accountAvatarFilesInUse(
  tx: Tx,
  organizationId: string,
  accountIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const files = new Set<string>()
  for (let i = 0; i < accountIds.length; i += 1000)
    for (const key of await tx.accounts.avatarKeysOf(organizationId, accountIds.slice(i, i + 1000)))
      for (const file of pictureFiles(key)) files.add(file)
  return files
}
