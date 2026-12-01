import { instantToZoned, zonedToInstant } from '../time/index.js'

// The nightly backup (§16.4, plan 11 P1–P3): when it runs, what its files are called, which of
// them stay, and what the platform's admin is told. The command lives in the image (ADR 028).

/** Local time of the nightly run, before the cleanups of the night (plan 11 Scelta 2). */
export const BACKUP_LOCAL_TIME = '03:10'
/** With no good run for this long the platform's admin is told (plan 11 P2). */
export const BACKUP_MISSING_MS = 26 * 3600_000
/** How many copies each folder keeps (§16.4). */
export const BACKUP_KEEP = { daily: 7, weekly: 4, monthly: 3 } as const

export type BackupFolder = keyof typeof BACKUP_KEEP
export const BACKUP_FOLDERS = Object.keys(BACKUP_KEEP) as BackupFolder[]

const FILE = /^feedway-(\d{4}-\d{2}-\d{2})-(\d{4})\.dump\.age$/
const DAY_MS = 86_400_000

/** Today's 03:10 in the zone, as an instant. */
export function backupSlot(now: Date, timeZone: string): Date {
  const { localDate } = instantToZoned(now, timeZone)
  return zonedToInstant(localDate, BACKUP_LOCAL_TIME, timeZone).instant
}

/**
 * True from today's 03:10 until a scheduled run starts. A run missed while the service was off
 * happens when it comes back, not twice; the day the clocks go back has one 03:10 only.
 */
export function backupDue(now: Date, lastScheduledAt: Date | null, timeZone: string): boolean {
  const slot = backupSlot(now, timeZone)
  if (now < slot) return false
  return lastScheduledAt === null || lastScheduledAt < slot
}

/** `feedway-2026-12-01-0310.dump.age`: local date and time, sortable, no names of clients. */
export function backupFileName(startedAt: Date, timeZone: string): string {
  const { localDate, localTime } = instantToZoned(startedAt, timeZone)
  return `feedway-${localDate}-${localTime.replace(':', '')}.dump.age`
}

/** The local date in a backup's file name; null for a file that is not one of ours. */
export function backupFileDate(name: string): string | null {
  return FILE.exec(name)?.[1] ?? null
}

const ours = (names: readonly string[]) =>
  names.filter((n) => backupFileDate(n) !== null).sort((a, b) => b.localeCompare(a))

/** The Sunday that opens the week of a local date (`YYYY-MM-DD`). */
function weekOf(localDate: string): string {
  const day = new Date(`${localDate}T12:00:00Z`)
  return new Date(day.getTime() - day.getUTCDay() * DAY_MS).toISOString().slice(0, 10)
}

const monthOf = (localDate: string) => localDate.slice(0, 7)

/**
 * The files each folder lets go. Copies are counted, never aged: after a week of failed runs the
 * last good copy is still there. Among the dailies, one copy per day (the latest). Files that are
 * not ours are never touched.
 */
export function rotation(
  copies: Record<BackupFolder, readonly string[]>,
): Record<BackupFolder, string[]> {
  const days = new Set<string>()
  const dailyKept = ours(copies.daily).filter((n) => {
    const date = backupFileDate(n) as string
    if (days.has(date) || days.size >= BACKUP_KEEP.daily) return false
    days.add(date)
    return true
  })
  const drop = (names: readonly string[], kept: readonly string[]) =>
    ours(names).filter((n) => !kept.includes(n))
  return {
    daily: drop(copies.daily, dailyKept),
    weekly: drop(copies.weekly, ours(copies.weekly).slice(0, BACKUP_KEEP.weekly)),
    monthly: drop(copies.monthly, ours(copies.monthly).slice(0, BACKUP_KEEP.monthly)),
  }
}

/**
 * Whether a new good copy is also the week's (from Sunday) and the month's: the first good copy
 * of the period, so a failed Sunday or first of the month does not leave the period without one.
 */
export function extraCopies(
  name: string,
  existing: { weekly: readonly string[]; monthly: readonly string[] },
): { weekly: boolean; monthly: boolean } {
  const date = backupFileDate(name)
  if (date === null) return { weekly: false, monthly: false }
  const has = (names: readonly string[], key: (d: string) => string) =>
    names.some((n) => {
      const d = backupFileDate(n)
      return d !== null && key(d) === key(date)
    })
  return { weekly: !has(existing.weekly, weekOf), monthly: !has(existing.monthly, monthOf) }
}

export type BackupRunStatus = 'running' | 'ok' | 'failed'
export type BackupState = 'ok' | 'late' | 'failed' | 'never'

/**
 * What Piattaforma → Stato says of the backup: the latest finished run failed, the last good one
 * is older than 26 hours, never one, or fine. A run under way is judged by the last good one.
 */
export function backupState(
  input: {
    lastRun: { status: BackupRunStatus; startedAt: Date } | null
    lastOkAt: Date | null
  },
  now: Date,
): BackupState {
  if (input.lastRun?.status === 'failed') return 'failed'
  if (input.lastOkAt === null) return 'never'
  return now.getTime() - input.lastOkAt.getTime() > BACKUP_MISSING_MS ? 'late' : 'ok'
}

/**
 * No good run for 26 hours, counted from the latest of the last good run and the moment the
 * backup came to this installation (its migration): an installation just updated is not
 * alarmed at once, and one whose service never starts is, a day later.
 */
export function backupMissing(
  input: { lastOkAt: Date | null; installedAt: Date | null },
  now: Date,
): boolean {
  const times = [input.lastOkAt, input.installedAt].filter((d): d is Date => d !== null)
  if (times.length === 0) return false
  const since = Math.max(...times.map((d) => d.getTime()))
  return now.getTime() - since > BACKUP_MISSING_MS
}

export const BACKUP_KINDS = ['scheduled', 'requested'] as const
export type BackupKind = (typeof BACKUP_KINDS)[number]
export const BACKUP_RUN_STATUSES = [
  'running',
  'ok',
  'failed',
] as const satisfies readonly BackupRunStatus[]

/**
 * Why a run failed, or (`restore_check_skipped`, on a good run) why the copy was not restored
 * as a test. Never the text of a secret: the short text that goes with it is cleaned too.
 */
export const BACKUP_ERROR_CODES = [
  'dump_failed',
  'restore_check_failed',
  'restore_check_skipped',
  'encrypt_failed',
  'write_failed',
  'library_failed',
  'interrupted',
  'unexpected',
] as const
export type BackupErrorCode = (typeof BACKUP_ERROR_CODES)[number]
/** The short text of an error kept with the run. */
export const BACKUP_ERROR_TEXT_MAX = 500
