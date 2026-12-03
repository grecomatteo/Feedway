import {
  BACKUP_ERROR_TEXT_MAX,
  BACKUP_KEEP,
  backupFileDate,
  backupDue,
  backupFileName,
  extraCopies,
  rotation,
  type BackupErrorCode,
  type BackupKind,
} from '@app/domain'
import {
  BackupStepError,
  type BackupTools,
  type DumpFile,
  type LibraryVault,
} from '../ports/backups.js'
import type { Clock } from '../ports/clock.js'
import type { Logger } from '../ports/logger.js'
import type { ExclusiveLock } from '../ports/media-processing.js'
import type { Storage } from '../ports/storage.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { copyLibrary, type LibraryCopyReport } from './backup-library.js'

// The backup service's loop (plan 11 Task 1, ADR 028). Every minute it looks at the clock (03:10
// in the installation's zone) and at the requests of «Fai un backup adesso»; one run at a time
// in the whole installation (the lock). A run: dump from one snapshot, restore it as a test,
// encrypt it into `daily/`, keep the week's and the month's copy, copy the library, mark the
// success, rotate, write the row. A dump that cannot be restored, or a file that cannot be
// written whole, makes a failed run and leaves no file in the rotation; a failed run never lets
// an old copy go.

/** The process name of the backup's rows in `system_heartbeats`. */
export const BACKUP_PROCESS = 'backup'
export const BACKUP_RUN_LOCK = 'platform.backup_run'

export interface BackupDeps {
  uow: UnitOfWork
  clock: Clock
  tools: BackupTools
  lock: ExclusiveLock
  logger: Logger
  /** TZ_DEFAULT: the 03:10 and the file names are in this zone */
  timeZone: string
  /** the library's files and their copy (Task 2) */
  library: { storage: Storage; vault: LibraryVault }
}

export type BackupTick =
  | { outcome: 'busy' }
  | { outcome: 'idle' }
  | { outcome: 'ok' | 'failed'; runId: string; kind: BackupKind }

/** One beat of the backup service (its container's host name). */
export async function recordBackupBeat(
  deps: Pick<BackupDeps, 'uow' | 'clock'>,
  input: { instance: string; version: string },
): Promise<void> {
  const at = deps.clock.now()
  await deps.uow.runAsSystem(
    'platform: the backup beats',
    (tx) =>
      tx.heartbeats.beat({
        process: BACKUP_PROCESS,
        instance: input.instance,
        at,
        details: { version: input.version, queues: 0 },
      }),
    { routine: true },
  )
}

/**
 * At start: a run left `running` by a service that stopped is failed, `interrupted`, and what it
 * left (the dump in clear, the test restore's copy of every agency) goes now, not at 03:10.
 */
export async function recoverInterruptedRuns(
  deps: Pick<BackupDeps, 'uow' | 'clock' | 'lock' | 'logger' | 'tools'>,
): Promise<number> {
  const run = await deps.lock.tryRun(BACKUP_RUN_LOCK, async () => {
    try {
      await deps.tools.discardLeftovers()
    } catch (error) {
      deps.logger.warn({ err: error }, 'backup leftovers not removed: the next run tries again')
    }
    return deps.uow.runAsSystem('platform: runs left by a backup that stopped', (tx) =>
      tx.backups.failRunning(deps.clock.now()),
    )
  })
  const failed = run.acquired ? run.value : 0
  if (failed > 0) deps.logger.warn({ failed }, 'backup runs interrupted by a stop')
  return failed
}

/** One minute of the loop: a run when it is due or asked for, otherwise nothing. */
export async function backupTick(deps: BackupDeps): Promise<BackupTick> {
  const run = await deps.lock.tryRun(BACKUP_RUN_LOCK, async (): Promise<BackupTick> => {
    const now = deps.clock.now()
    const start = await deps.uow.runAsSystem(
      'platform: is a backup due',
      async (tx) => {
        const requested = await tx.backups.takeRequests(now)
        const scheduled = backupDue(now, await tx.backups.lastScheduledStart(), deps.timeZone)
        if (!scheduled && requested === 0) return null
        // the night's run answers the requests of the same minute too
        const kind: BackupKind = scheduled ? 'scheduled' : 'requested'
        return { kind, id: await tx.backups.startRun({ kind, at: now }) }
      },
      { routine: true },
    )
    if (start === null) return { outcome: 'idle' }
    const outcome = await runBackup(deps, start.id, now)
    return { outcome, runId: start.id, kind: start.kind }
  })
  return run.acquired ? run.value : { outcome: 'busy' }
}

const short = (text: string) => text.slice(0, BACKUP_ERROR_TEXT_MAX)

/**
 * A failed run that wrote its copy (the library or `last_success` failed after it) rotates only
 * past twice the daily copies: the good copies of the last days stay, and nights that keep
 * failing do not fill the disk with one copy each (review of PR 445).
 */
const CROWDED_DAILY = 2 * BACKUP_KEEP.daily

async function rotate(tools: BackupTools, onlyWhenCrowded = false): Promise<void> {
  const copies = await tools.copies()
  if (
    onlyWhenCrowded &&
    copies.daily.filter((n) => backupFileDate(n) !== null).length <= CROWDED_DAILY
  )
    return
  const gone = rotation(copies)
  for (const folder of ['daily', 'weekly', 'monthly'] as const)
    for (const old of gone[folder]) await tools.remove(folder, old)
}

async function runBackup(
  deps: BackupDeps,
  runId: string,
  startedAt: Date,
): Promise<'ok' | 'failed'> {
  const { tools, logger } = deps
  let dump: DumpFile | null = null
  let library: LibraryCopyReport | null = null
  let verified: boolean | null = null
  let note: BackupErrorCode | null = null
  let failure: { code: BackupErrorCode; text: string } | null = null
  let stored = false
  try {
    dump = await tools.dump()
    const check = await tools.restoreCheck(dump)
    if (check.outcome === 'failed') {
      verified = false
      throw new BackupStepError('restore_check_failed', check.text)
    }
    if (check.outcome === 'ok') verified = true
    else note = 'restore_check_skipped'
    const name = backupFileName(startedAt, deps.timeZone)
    await tools.store(dump, name)
    stored = true
    const before = await tools.copies()
    const extra = extraCopies(name, before)
    if (extra.weekly) await tools.link(name, 'weekly')
    if (extra.monthly) await tools.link(name, 'monthly')
    // the database's copy is safe now: the library comes after, and a file that fails does
    // not take it away
    try {
      // a file found gone is dated with the run's start: a restore of this run's database
      // leaves it out (libraryToRestore)
      library = await copyLibrary({
        ...deps.library,
        clock: { now: () => startedAt },
        logger,
      })
    } catch (error) {
      if (error instanceof BackupStepError) throw error
      logger.error({ err: error }, 'library copy failed')
      throw new BackupStepError('library_failed', 'copia della libreria non riuscita: vedi i log')
    }
    if (library.failed > 0)
      throw new BackupStepError(
        'library_failed',
        `${String(library.failed)} file della libreria non copiati: riprova al prossimo giro`,
      )
    await tools.markSuccess(deps.clock.now())
    // only a run that ended well lets old copies go: a failed one (even after its file was
    // written) leaves the good copies as they were, and the next good run rotates
    await rotate(tools).catch((error: unknown) => {
      logger.warn({ err: error, runId }, 'old backup copies not removed: the next run tries again')
    })
  } catch (error) {
    failure =
      error instanceof BackupStepError
        ? { code: error.code, text: error.text }
        : { code: 'unexpected', text: 'errore imprevisto: vedi i log del backup' }
    logger.error(
      { err: error instanceof BackupStepError ? undefined : error, code: failure.code, runId },
      'backup run failed',
    )
    if (stored)
      await rotate(tools, true).catch((err: unknown) => {
        logger.warn({ err, runId }, 'old backup copies not removed: the next run tries again')
      })
  } finally {
    if (dump !== null) await tools.discard(dump)
  }
  const disk = await tools.disk().catch(() => null)
  await deps.uow.runAsSystem('platform: a backup run ends', (tx) =>
    tx.backups.finishRun(runId, {
      status: failure === null ? 'ok' : 'failed',
      finishedAt: deps.clock.now(),
      dumpBytes: dump?.bytes ?? null,
      libraryBytes: library?.bytes ?? null,
      libraryFiles: library?.files ?? null,
      verified,
      errorCode: failure?.code ?? note,
      errorText: failure === null ? null : short(failure.text),
      freeBytes: disk?.freeBytes ?? null,
      totalBytes: disk?.totalBytes ?? null,
    }),
  )
  if (failure === null) logger.info({ runId, bytes: dump?.bytes, verified }, 'backup run done')
  return failure === null ? 'ok' : 'failed'
}
