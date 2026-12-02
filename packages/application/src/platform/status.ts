import {
  BACKUP_LOCAL_TIME,
  CLEANUP_LOCAL_TIME,
  CLEANUP_STALE_MS,
  CLEANUP_TIME_ZONE,
  DomainError,
  backupState,
  diskLevel,
  diskUsedRatio,
  nextLocalTime,
  restoreCheckState,
  sameDisk,
  type BackupState,
  type DiskLevel,
  type DiskUsage,
  type RestoreCheckState,
} from '@app/domain'
import type { BackupRunRecord, RestoreCheckRecord } from '../ports/backups.js'
import type { Clock } from '../ports/clock.js'
import type { DiskGauge } from '../ports/disk-gauge.js'
import type { MaintenanceRunRecord } from '../ports/maintenance-runs.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { BACKUP_PROCESS } from './backup-run.js'
import {
  assertPlatform,
  NO_REQUEST,
  platformAuthor,
  type PlatformCaller,
  type PlatformRequest,
} from './platform-actor.js'
import { WORKER_PROCESS, beatsWithHealth, type ProcessBeat } from './worker-watch.js'

// Piattaforma → Stato (plan 11 Task 5, P7): what the administrator opens from the phone when an
// alarm comes. The worker's beats, the backup, the disk and the night's clean-up, read from the
// database (the web never mounts BACKUP_DIR) and from the media volume. The platform's only.

export interface PlatformStatusDeps {
  uow: UnitOfWork
  clock: Clock
  disk: DiskGauge
  /** TZ_DEFAULT: the night's jobs run at local times */
  timeZone: string
}

export interface StatusDisk extends DiskUsage {
  /** `shared`: the media volume and BACKUP_DIR are one disk; `backup` is as the last run saw it */
  kind: 'shared' | 'media' | 'backup'
  usedRatio: number
  level: DiskLevel
  /** when it was measured: now for the media volume, the last run's end for BACKUP_DIR */
  measuredAt: Date
}

export interface PlatformStatus {
  now: Date
  /** TZ_DEFAULT: the page says the times of the night in the server's zone */
  timeZone: string
  workers: ProcessBeat[]
  backup: {
    state: BackupState
    /** the backup service's own beat; null: it never beat (not installed, or never started) */
    service: ProcessBeat | null
    lastOk: BackupRunRecord | null
    /** the latest run when it failed */
    lastFailed: BackupRunRecord | null
    running: BackupRunRecord | null
    nextAt: Date
    /** «Fai un backup adesso» still waiting for the service */
    request: { requestedAt: Date } | null
    restoreCheck: { state: RestoreCheckState; last: RestoreCheckRecord | null }
  }
  disks: StatusDisk[]
  cleanup: {
    /** the latest run that ended, done or failed */
    last: MaintenanceRunRecord | null
    running: boolean
    /** bytes of files the last run removed */
    freedBytes: number
    nextAt: Date
  }
}

const disk = (kind: StatusDisk['kind'], usage: DiskUsage, measuredAt: Date): StatusDisk => ({
  kind,
  ...usage,
  usedRatio: diskUsedRatio(usage),
  level: diskLevel(usage),
  measuredAt,
})

/** The disks the page shows: one row when they are the same, two when not, none unmeasured. */
function disksOf(media: DiskUsage | null, lastRun: BackupRunRecord | null, now: Date) {
  const backup =
    lastRun?.freeBytes != null && lastRun.totalBytes != null && lastRun.finishedAt !== null
      ? {
          usage: { freeBytes: lastRun.freeBytes, totalBytes: lastRun.totalBytes },
          at: lastRun.finishedAt,
        }
      : null
  if (media === null) return backup ? [disk('backup', backup.usage, backup.at)] : []
  if (backup === null || sameDisk(media, backup.usage)) return [disk('shared', media, now)]
  return [disk('media', media, now), disk('backup', backup.usage, backup.at)]
}

const freedBytes = (run: MaintenanceRunRecord | null) =>
  run === null ? 0 : Object.values(run.removed).reduce((sum, r) => sum + (r.bytes ?? 0), 0)

/** A run left `running` for hours was cut off: it counts as failed, ended when it started. */
function cutOff(run: MaintenanceRunRecord, now: Date): MaintenanceRunRecord {
  if (run.status !== 'running' || now.getTime() - run.startedAt.getTime() < CLEANUP_STALE_MS)
    return run
  return { ...run, status: 'failed', finishedAt: run.startedAt, errorText: 'interrupted' }
}

export async function getPlatformStatus(
  deps: PlatformStatusDeps,
  caller: PlatformCaller,
  request: PlatformRequest = NO_REQUEST,
): Promise<PlatformStatus> {
  assertPlatform(caller, 'platform.integrations.manage')
  const media = await deps.disk.measure()
  return deps.uow.runAsSystem('platform: read the status', async (tx) => {
    await platformAuthor(tx, caller, request)
    const now = deps.clock.now()
    const beats = beatsWithHealth(await tx.heartbeats.list(), now)
    const [latest] = await tx.backups.latestRuns(1)
    const lastOk = await tx.backups.lastOkRun()
    const lastFinished =
      latest?.status === 'running'
        ? ((await tx.backups.latestRuns(5)).find((r) => r.status !== 'running') ?? null)
        : (latest ?? null)
    const lastCheck = await tx.backups.lastRestoreCheck()
    const installedAt = await tx.backups.installedAt()
    const runs = (await tx.maintenanceRuns.latest(5)).map((r) => cutOff(r, now))
    const lastCleanup = runs.find((r) => r.status !== 'running') ?? null
    return {
      now,
      timeZone: deps.timeZone,
      workers: beats.filter((b) => b.process === WORKER_PROCESS),
      backup: {
        state: backupState(
          {
            lastRun: lastFinished
              ? { status: lastFinished.status, startedAt: lastFinished.startedAt }
              : null,
            lastOkAt: lastOk?.finishedAt ?? null,
          },
          now,
        ),
        service: beats.find((b) => b.process === BACKUP_PROCESS) ?? null,
        lastOk,
        lastFailed: lastFinished?.status === 'failed' ? lastFinished : null,
        running: latest?.status === 'running' ? latest : null,
        nextAt: nextLocalTime(now, BACKUP_LOCAL_TIME, deps.timeZone),
        request: await tx.backups.openRequest(),
        restoreCheck: {
          state: restoreCheckState(
            {
              last: lastCheck
                ? { checkedAt: lastCheck.checkedAt, ok: lastCheck.status === 'ok' }
                : null,
              installedAt,
            },
            now,
          ),
          last: lastCheck,
        },
      },
      disks: disksOf(media, lastFinished, now),
      cleanup: {
        last: lastCleanup,
        running: runs[0]?.status === 'running',
        freedBytes: freedBytes(lastCleanup),
        nextAt: nextLocalTime(now, CLEANUP_LOCAL_TIME, CLEANUP_TIME_ZONE),
      },
    }
  })
}

export type BackupRequestOutcome = { requestedAt: Date }

/**
 * «Fai un backup adesso»: a request the backup service takes within a minute. One open at a
 * time: while one waits, or a run is under way, a second is refused (the unique index decides
 * between two at once); the route is rate limited too.
 * The activity log says who asked.
 */
export async function requestBackup(
  deps: Pick<PlatformStatusDeps, 'uow' | 'clock'>,
  caller: PlatformCaller,
  request: PlatformRequest = NO_REQUEST,
): Promise<BackupRequestOutcome> {
  assertPlatform(caller, 'platform.integrations.manage')
  return deps.uow.runAsSystem('platform: ask for a backup', async (tx) => {
    const author = await platformAuthor(tx, caller, request)
    const at = deps.clock.now()
    // a run under way: the next one would only copy the same again, right after
    const [latest] = await tx.backups.latestRuns(1)
    if (latest?.status === 'running')
      throw new DomainError(
        'CONFLICT',
        'C’è un backup in corso: quando finisce lo vedi qui, senza chiederne un altro',
      )
    if (!(await tx.backups.request({ requestedBy: author.actorId, at })))
      throw new DomainError(
        'CONFLICT',
        'C’è già un backup richiesto: parte entro un minuto, se il servizio di backup è acceso',
      )
    await tx.audit.record({
      organizationId: null,
      actorId: author.actorId,
      source: author.source,
      action: 'platform.backup_requested',
      entity: 'backup',
      entityId: null,
      workspaceId: null,
      ip: author.ip,
      data: {},
    })
    return { requestedAt: at }
  })
}
