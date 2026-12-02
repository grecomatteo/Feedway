import { diskAlarm, diskUsedRatio } from '@app/domain'
import type { Clock } from '../ports/clock.js'
import type { DiskGauge } from '../ports/disk-gauge.js'
import type { Logger } from '../ports/logger.js'
import type { ExclusiveLock } from '../ports/media-processing.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// The web's watch over the disk (plan 11 P8), every minute next to the worker's and the backup's.
// A full disk stops uploads, conversions and the backup: `system.disk_low` once past 90%, then
// `system.disk_ok` once back under 85%, nothing in between (the newest of the two is the state,
// as for the worker; the night's clean-up keeps it). Through the outbox: the worker sends them.

export const DISK_WATCH_LOCK = 'platform.disk_watch'
const ALARMS = ['system.disk_low', 'system.disk_ok'] as const

export interface DiskWatchDeps {
  uow: UnitOfWork
  clock: Clock
  lock: ExclusiveLock
  logger: Logger
  disk: DiskGauge
}

export interface DiskWatchReport {
  outcome: 'busy' | 'unmeasured' | 'same' | 'low' | 'ok'
}

export async function watchDisk(deps: DiskWatchDeps): Promise<DiskWatchReport> {
  const disk = await deps.disk.measure()
  if (disk === null) return { outcome: 'unmeasured' }
  const run = await deps.lock.tryRun(DISK_WATCH_LOCK, () =>
    deps.uow.runAsSystem(
      'platform: the watch over the disk',
      async (tx): Promise<DiskWatchReport> => {
        const last = await tx.outbox.latestPlatform(ALARMS)
        const alarm = diskAlarm(disk, last?.type === 'system.disk_low')
        if (alarm === null) return { outcome: 'same' }
        await tx.outbox.record({
          organizationId: null,
          type: alarm === 'low' ? 'system.disk_low' : 'system.disk_ok',
          payload: {
            usedPercent: Math.round(diskUsedRatio(disk) * 100),
            freeBytes: disk.freeBytes,
            totalBytes: disk.totalBytes,
            at: deps.clock.now().toISOString(),
          },
        })
        return { outcome: alarm }
      },
      { routine: true },
    ),
  )
  if (!run.acquired) return { outcome: 'busy' }
  if (run.value.outcome === 'low' || run.value.outcome === 'ok')
    deps.logger.warn({ outcome: run.value.outcome, ...disk }, 'disk watch: the disk changed')
  return run.value
}
