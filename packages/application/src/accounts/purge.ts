import { pictureFiles } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/** The files of the pictures these accounts of the agency still name (plan 11 Task 3). */
export async function accountAvatarFilesInUse(
  tx: Tx,
  organizationId: string,
  accountIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (accountIds.length === 0) return new Set()
  const keys = await tx.accounts.avatarKeysOf(organizationId, accountIds)
  return new Set(keys.flatMap((k) => pictureFiles(k)))
}
