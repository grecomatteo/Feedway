import { MAINTENANCE_BATCH, maintenanceCutoffs } from '@app/domain'
import type { Tx } from '../ports/tx.js'

// What the night's general clean-up asks the notifications module (plan 11 Task 3, D-130 R6):
// the rows it owns that nobody needs any more. `maintenance` calls these, never the tables.

/**
 * The agency's notifications read 90 days ago, or written 180 days ago, and the deliveries sent
 * (failed, skipped) 30 days ago. `organizationId` null: the platform's rows, in the system scope.
 */
export function purgeOldNotifications(
  tx: Tx,
  organizationId: string | null,
  now: Date,
): Promise<{ notifications: number; deliveries: number }> {
  const cut = maintenanceCutoffs(now)
  return tx.notifications.purgeOld(
    organizationId,
    {
      readBefore: cut.notificationsReadBefore,
      allBefore: cut.notificationsAllBefore,
      deliveriesBefore: cut.deliveriesBefore,
    },
    MAINTENANCE_BATCH,
  )
}

/** The outbox events dispatched 30 days ago (a year for those with a dedupe key): system scope. */
export function purgeDispatchedEvents(tx: Tx, now: Date): Promise<number> {
  const cut = maintenanceCutoffs(now)
  return tx.outbox.purgeDispatched(
    { before: cut.outboxBefore, keyedBefore: cut.outboxKeyedBefore },
    MAINTENANCE_BATCH,
  )
}
