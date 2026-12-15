import { MAINTENANCE_BATCH, maintenanceCutoffs } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/** The agency's client links expired or revoked `ENDED_SHARE_LINK_DAYS` ago (plan 11 Task 3, prova 0.20.0): a live one stays. */
export function purgeEndedShareLinks(tx: Tx, organizationId: string, now: Date): Promise<number> {
  return tx.shareLinks.purgeEnded(
    organizationId,
    maintenanceCutoffs(now).shareLinksBefore,
    MAINTENANCE_BATCH,
  )
}
