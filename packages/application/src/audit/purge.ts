import { MAINTENANCE_BATCH } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/**
 * The activity log is kept a month (Matteo, 1/12, D-148 punto 3): older entries go, without a
 * summary, except the few the code reads back later (`AUDIT_ACTIONS_KEPT`, 25 months). The times
 * are in the database function (`audit_purge`). `organizationId` null: the entries of no agency
 * (the platform's and the personal ones), in the system scope.
 */
export function purgeOldAuditEntries(tx: Tx, organizationId: string | null): Promise<number> {
  return tx.audit.purgeOld({ platformOnly: organizationId === null, limit: MAINTENANCE_BATCH })
}
