import { BACKUP_MISSING_MS, backupMissing, instantToZoned } from '@app/domain'
import type { Clock } from '../ports/clock.js'
import type { Logger } from '../ports/logger.js'
import type { ExclusiveLock } from '../ports/media-processing.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// The web's watch over the backup (plan 11 P2), every minute next to the worker's: the alarm
// comes even when the backup's container is down or never starts. `system.backup_failed` once
// for each failed run, and once when no run has been good for 26 hours (counted from the last
// good run, or from when the backup came to this installation: also when the service never
// starts, and never beats). A failed run each night is one alarm a night: the
// «missing» alarm waits 26 hours from the last alarm, so the nightly failures cover it.
// The events go through the outbox like the others: the worker's dispatcher sends them (when the
// worker is the one that stopped, its own alarm says so).

export const BACKUP_WATCH_LOCK = 'platform.backup_watch'
/** On the first run after an update, failures older than this are not told any more. */
const LOOK_BACK_MS = 48 * 3600_000

export interface BackupWatchDeps {
  uow: UnitOfWork
  clock: Clock
  lock: ExclusiveLock
  logger: Logger
  /** TZ_DEFAULT: the day the «missing» alarm names */
  timeZone: string
}

export interface BackupWatchReport {
  outcome: 'busy' | 'quiet' | 'alarm'
  /** failed runs told by this run */
  failed: number
  missing: boolean
}

export async function watchBackup(deps: BackupWatchDeps): Promise<BackupWatchReport> {
  const run = await deps.lock.tryRun(BACKUP_WATCH_LOCK, () =>
    deps.uow.runAsSystem(
      'platform: the watch over the backup',
      async (tx): Promise<BackupWatchReport> => {
        const now = deps.clock.now()
        const last = await tx.outbox.latestPlatform(['system.backup_failed'])
        // a fixed look back: the run's own key tells each failure once (two clocks never meet)
        const since = now.getTime() - LOOK_BACK_MS
        let failed = 0
        for (const r of await tx.backups.failedSince(new Date(since))) {
          const written = await tx.outbox.record({
            organizationId: null,
            type: 'system.backup_failed',
            payload: { reason: 'failed', runId: r.id, errorCode: r.errorCode },
            dedupeKey: `backup_failed:${r.id}`,
          })
          if (written) failed += 1
        }
        let missing = false
        const quietSince =
          last === null || now.getTime() - last.createdAt.getTime() > BACKUP_MISSING_MS
        if (failed === 0 && quietSince) {
          const lastOkAt = await tx.backups.lastOkAt()
          const installedAt = await tx.backups.installedAt()
          if (backupMissing({ lastOkAt, installedAt }, now)) {
            const day = instantToZoned(now, deps.timeZone).localDate
            missing = await tx.outbox.record({
              organizationId: null,
              type: 'system.backup_failed',
              payload: { reason: 'missing', lastOkAt: lastOkAt?.toISOString() ?? null, day },
              // one a day at most, whatever runs at the same minute (index NULLS NOT DISTINCT)
              dedupeKey: `backup_missing:${day}`,
            })
          }
        }
        return { outcome: failed > 0 || missing ? 'alarm' : 'quiet', failed, missing }
      },
      { routine: true },
    ),
  )
  if (!run.acquired) return { outcome: 'busy', failed: 0, missing: false }
  if (run.value.outcome === 'alarm') deps.logger.warn({ ...run.value }, 'backup watch: alarm')
  return run.value
}
