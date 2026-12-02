import type { BackupRunRecord, PlatformStatus } from '@app/application'
import { createDiskGauge } from '@app/infrastructure'
import type { Deps } from './deps'

/** The disk the web sees: the media volume (plan 11 Task 5, P8). */
export const mediaDisk = (deps: Deps) => createDiskGauge(deps.config.mediaRoot)

export function platformStatusDeps(deps: Deps) {
  return {
    uow: deps.uow,
    clock: deps.clock,
    disk: mediaDisk(deps),
    timeZone: deps.config.defaultTimezone,
  }
}

const iso = (d: Date | null) => (d === null ? null : d.toISOString())

/** A run as the page needs it: never the short text of an error, which only the logs keep. */
const runDto = (r: BackupRunRecord | null) =>
  r === null
    ? null
    : {
        startedAt: r.startedAt.toISOString(),
        finishedAt: iso(r.finishedAt),
        dumpBytes: r.dumpBytes,
        libraryBytes: r.libraryBytes,
        libraryFiles: r.libraryFiles,
        verified: r.verified,
        errorCode: r.errorCode,
      }

export function platformStatusDto(view: PlatformStatus) {
  const { backup, cleanup } = view
  return {
    now: view.now.toISOString(),
    timeZone: view.timeZone,
    workers: view.workers.map((w) => ({
      instance: w.instance,
      lastBeatAt: w.lastBeatAt.toISOString(),
      health: w.health,
      version: w.details?.version ?? null,
    })),
    backup: {
      state: backup.state,
      service: backup.service
        ? { lastBeatAt: backup.service.lastBeatAt.toISOString(), health: backup.service.health }
        : null,
      lastOk: runDto(backup.lastOk),
      lastFailed: runDto(backup.lastFailed),
      running: backup.running ? { startedAt: backup.running.startedAt.toISOString() } : null,
      nextAt: backup.nextAt.toISOString(),
      request: backup.request ? { requestedAt: backup.request.requestedAt.toISOString() } : null,
      restoreCheck: {
        state: backup.restoreCheck.state,
        checkedAt: iso(backup.restoreCheck.last?.checkedAt ?? null),
      },
    },
    disks: view.disks.map((d) => ({
      kind: d.kind,
      freeBytes: d.freeBytes,
      totalBytes: d.totalBytes,
      usedPercent: Math.floor(d.usedRatio * 100),
      level: d.level,
      measuredAt: d.measuredAt.toISOString(),
    })),
    cleanup: {
      last:
        cleanup.last === null || cleanup.last.finishedAt === null
          ? null
          : {
              finishedAt: cleanup.last.finishedAt.toISOString(),
              status: cleanup.last.status === 'failed' ? ('failed' as const) : ('done' as const),
              freedBytes: cleanup.freedBytes,
              removedRows: Object.values(cleanup.last.removed).reduce((n, r) => n + r.rows, 0),
            },
      running: cleanup.running,
      nextAt: cleanup.nextAt.toISOString(),
    },
  }
}
