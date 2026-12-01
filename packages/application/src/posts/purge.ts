import { MAINTENANCE_BATCH, maintenanceCutoffs } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/**
 * The rows (texts included) of the agency's imports in bulk finished 30 days ago (plan 11
 * Task 3, D-123 punto 28): the import, its status and its summary stay.
 */
export function purgeBulkImportRows(tx: Tx, organizationId: string, now: Date): Promise<number> {
  return tx.bulkImports.clearRowsFinishedBefore(
    organizationId,
    maintenanceCutoffs(now).bulkImportRowsBefore,
    MAINTENANCE_BATCH,
  )
}
