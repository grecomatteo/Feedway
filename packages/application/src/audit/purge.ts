import { AUDIT_ACTIONS_KEPT, MAINTENANCE_BATCH, maintenanceCutoffs } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/**
 * The activity log is kept a month (Matteo, 1/12, D-148 punto 3): older entries go, without a
 * summary, except the few the code reads back later (`AUDIT_ACTIONS_KEPT`). `organizationId`
 * null: the entries of no agency (the platform's and the personal ones), in the system scope.
 */
export function purgeOldAuditEntries(
  tx: Tx,
  organizationId: string | null,
  now: Date,
): Promise<number> {
  return tx.audit.purgeBefore({
    before: maintenanceCutoffs(now).auditBefore,
    keep: AUDIT_ACTIONS_KEPT,
    platformOnly: organizationId === null,
    limit: MAINTENANCE_BATCH,
  })
}
