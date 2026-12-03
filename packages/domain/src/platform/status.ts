import { instantToZoned, zonedToInstant } from '../time/index.js'

// Piattaforma → Stato (plan 11 Task 5, P7 and P8): the thresholds of the disk, when the
// administrator is reminded of the monthly restore test, and when the night's jobs come next.

/** The bar turns amber from here (RESOCONTO, cruscotto n. 4). */
export const DISK_WARN_RATIO = 0.8
/** The bar turns red and `system.disk_low` is told (P8). */
export const DISK_LOW_RATIO = 0.9
/** Back under this, `system.disk_ok`: between 85% and 90% nothing new is told. */
export const DISK_OK_RATIO = 0.85

export type DiskLevel = 'ok' | 'warning' | 'danger'

export interface DiskUsage {
  freeBytes: number
  totalBytes: number
}

/**
 * A disk's usage from `statfs`, as `df` counts it: the free space is what a process of the app
 * can still use (`bavail`), and the size leaves out the blocks the file system keeps for root
 * (`bfree - bavail`, often 5%). Counted as used they put the percentage 3 points above `df`
 * (prova della 0.17.0).
 */
export function diskUsageOfStatfs(s: {
  bsize: number
  blocks: number
  bfree: number
  bavail: number
}): DiskUsage {
  const reserved = Math.max(0, s.bfree - s.bavail)
  return { freeBytes: s.bavail * s.bsize, totalBytes: (s.blocks - reserved) * s.bsize }
}

/** The share of the disk in use, from 0 to 1; 0 for a disk that reports no size. */
export function diskUsedRatio(disk: DiskUsage): number {
  if (disk.totalBytes <= 0) return 0
  const used = (disk.totalBytes - disk.freeBytes) / disk.totalBytes
  return Math.min(1, Math.max(0, used))
}

/** Grey under 80%, amber from 80%, red from 90%. */
export function diskLevel(disk: DiskUsage): DiskLevel {
  const used = diskUsedRatio(disk)
  if (used >= DISK_LOW_RATIO) return 'danger'
  if (used >= DISK_WARN_RATIO) return 'warning'
  return 'ok'
}

/**
 * What the minute's watch tells, given whether the last alarm told was `disk_low`: low once when
 * the disk passes 90%, ok once when it is back under 85%, nothing in between.
 */
export function diskAlarm(disk: DiskUsage, lowTold: boolean): 'low' | 'ok' | null {
  const used = diskUsedRatio(disk)
  if (!lowTold && used >= DISK_LOW_RATIO) return 'low'
  if (lowTold && used < DISK_OK_RATIO) return 'ok'
  return null
}

/**
 * Two measures are the same disk when they have the same size: the media volume and BACKUP_DIR
 * sit on the VPS's one disk unless someone mounted another.
 */
export function sameDisk(a: DiskUsage, b: DiskUsage): boolean {
  return a.totalBytes === b.totalBytes
}

/** The monthly test with the key (`restore-check.sh`) is reminded after this long (P3). */
export const RESTORE_CHECK_DUE_MS = 35 * 86_400_000

export type RestoreCheckState = 'ok' | 'failed' | 'due' | 'never'

/**
 * The monthly test: its last outcome, or `due` past 35 days. Never made is `never` for the first
 * 35 days after the backup came to this installation, then `due` like an old one.
 */
export function restoreCheckState(
  input: { last: { checkedAt: Date; ok: boolean } | null; installedAt: Date | null },
  now: Date,
): RestoreCheckState {
  const since = input.last?.checkedAt ?? input.installedAt
  const old = since !== null && now.getTime() - since.getTime() > RESTORE_CHECK_DUE_MS
  if (input.last === null) return old ? 'due' : 'never'
  if (!input.last.ok) return 'failed'
  return old ? 'due' : 'ok'
}

/** Local time of the night's general clean-up (plan 11 Scelta 2, `MAINTENANCE_CLEANUP_CRON`). */
export const CLEANUP_LOCAL_TIME = '04:15'
/** The clean-up runs in Italian time, as the other night jobs of the worker; not in TZ_DEFAULT. */
export const CLEANUP_TIME_ZONE = 'Europe/Rome'
/**
 * A clean-up still `running` after this long was cut off (the worker died or restarted): the
 * page says it failed, not «In corso» until the next night. A night's run takes minutes.
 */
export const CLEANUP_STALE_MS = 6 * 60 * 60 * 1000

/** The next `HH:MM` of the zone after `now`: today's if still to come, else tomorrow's. */
export function nextLocalTime(now: Date, localTime: string, timeZone: string): Date {
  const { localDate } = instantToZoned(now, timeZone)
  const today = zonedToInstant(localDate, localTime, timeZone).instant
  if (today > now) return today
  // noon of the next day, so a day of 23 or 25 hours never lands on the same date
  const noon = zonedToInstant(localDate, '12:00', timeZone).instant
  const tomorrow = instantToZoned(new Date(noon.getTime() + 86_400_000), timeZone).localDate
  return zonedToInstant(tomorrow, localTime, timeZone).instant
}
