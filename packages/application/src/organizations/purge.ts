import { pictureFiles } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/** The files of the agency's logo, its copy for the emails included (plan 11 Task 3). */
export async function logoFilesInUse(tx: Tx, organizationId: string): Promise<ReadonlySet<string>> {
  const key = await tx.branding.logoKey(organizationId)
  return new Set(key === null ? [] : pictureFiles(key))
}
