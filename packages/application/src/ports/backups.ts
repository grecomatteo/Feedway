import type {
  BackupErrorCode,
  BackupFolder,
  BackupKind,
  BackupRunStatus,
  LibraryIndexEntry,
} from '@app/domain'

// The nightly backup (plan 11 P1–P3, ADR 028): the rows of its runs, and the tools that make the
// copy. The platform's only, with no agency data: read and written in the system scope only.

export interface BackupRunRecord {
  id: string
  kind: BackupKind
  status: BackupRunStatus
  startedAt: Date
  finishedAt: Date | null
  dumpBytes: number | null
  libraryBytes: number | null
  libraryFiles: number | null
  /** the copy was restored as a test and matched; null: not tested (no space, or still running) */
  verified: boolean | null
  errorCode: BackupErrorCode | null
  errorText: string | null
  freeBytes: number | null
  totalBytes: number | null
}

export interface BackupRunEnd {
  status: 'ok' | 'failed'
  finishedAt: Date
  dumpBytes: number | null
  libraryBytes: number | null
  libraryFiles: number | null
  verified: boolean | null
  errorCode: BackupErrorCode | null
  errorText: string | null
  freeBytes: number | null
  totalBytes: number | null
}

/**
 * `backup_runs` and `backup_requests`. The writes are the backup service's, connected as
 * `postgres`: the runtime role may only read the runs and add a request (migrate.ts).
 */
export interface BackupsRepository {
  startRun(input: { kind: BackupKind; at: Date }): Promise<string>
  finishRun(id: string, end: BackupRunEnd): Promise<void>
  /** Runs left `running` by a service that stopped: failed, `interrupted`. Returns how many. */
  failRunning(at: Date): Promise<number>
  /** Takes every open request at once (two at the same time make one run); how many. */
  takeRequests(at: Date): Promise<number>
  lastScheduledStart(): Promise<Date | null>
  /** The latest runs, newest first. */
  latestRuns(limit: number): Promise<BackupRunRecord[]>
  /** When the last good run ended. */
  lastOkAt(): Promise<Date | null>
  /** When the backup came to this installation (migration 0044); null if the row is missing. */
  installedAt(): Promise<Date | null>
  /** Failed runs that ended after `since`, oldest first. */
  failedSince(since: Date): Promise<BackupRunRecord[]>
  /** The last good run, for its size and test (Piattaforma → Stato). */
  lastOkRun(): Promise<BackupRunRecord | null>
  /**
   * «Fai un backup adesso» (Piattaforma → Stato): false when a request is already waiting (one
   * open at a time, a unique index: two clicks in the same instant make one).
   */
  request(input: { requestedBy: string | null; at: Date }): Promise<boolean>
  /** The request still waiting for the backup service, if any. */
  openRequest(): Promise<{ requestedAt: Date } | null>
  /** The latest monthly test with the key (`restore-check.sh`). */
  lastRestoreCheck(): Promise<RestoreCheckRecord | null>
}

/** The page needs when and how: the error's text stays in the table and the script's output. */
export interface RestoreCheckRecord {
  checkedAt: Date
  status: 'ok' | 'failed'
  tablesChecked: number
}

/** What the database held when it was dumped, to compare the test restore with. */
export interface DumpExpectation {
  /** rows of the main tables */
  rows: Readonly<Record<string, number>>
  /** row level security policies in `public` */
  policies: number
  /** tables with FORCE ROW LEVEL SECURITY in `public` */
  forced: number
}

/** The dump in clear, on the backup's work volume: never in BACKUP_DIR, never in /tmp. */
export interface DumpFile {
  path: string
  bytes: number
  expected: DumpExpectation
}

export type RestoreCheckResult =
  | { outcome: 'ok'; tablesChecked: number }
  /** not enough free disk for a second copy of the database */
  | { outcome: 'skipped' }
  | { outcome: 'failed'; text: string }

/** A step of the run that failed; `text` is short and never holds a secret. */
export class BackupStepError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    readonly text: string,
  ) {
    super(text)
    this.name = 'BackupStepError'
  }
}

/** The files of the copy, in BACKUP_DIR (the folder rclone takes to Google Drive). */
export interface BackupTools {
  /** The disk of BACKUP_DIR. */
  disk(): Promise<{ freeBytes: number; totalBytes: number }>
  /** What a run that stopped half way left: the dump in clear and the test restore's database. */
  discardLeftovers(): Promise<void>
  /** `pg_dump -Fc` as `postgres`, from one snapshot with the counts; BackupStepError on failure. */
  dump(): Promise<DumpFile>
  /** Restores the dump in a database of its own, compares, and drops it. */
  restoreCheck(dump: DumpFile): Promise<RestoreCheckResult>
  /** Encrypts the dump with age into `daily/<name>` (a temporary file, then a rename). */
  store(dump: DumpFile, name: string): Promise<void>
  /** The names in each folder. */
  copies(): Promise<Record<BackupFolder, string[]>>
  /** A hard link of `daily/<name>` in `folder`: rclone takes it as a file of its own. */
  link(name: string, folder: Exclude<BackupFolder, 'daily'>): Promise<void>
  remove(folder: BackupFolder, name: string): Promise<void>
  /** `last_success`, for whoever watches the folder from outside. */
  markSuccess(at: Date): Promise<void>
  /** Removes the dump in clear. Never throws. */
  discard(dump: DumpFile): Promise<void>
}

/**
 * The library's copy in `BACKUP_DIR/library` (plan 11 P4): one file encrypted with age for each
 * storage key, and the index of the last run. Writes reach their name whole (temporary, rename).
 */
export interface LibraryVault {
  /** The index of the last run that finished; empty when there is none. */
  readIndex(): Promise<LibraryIndexEntry[]>
  writeIndex(entries: readonly LibraryIndexEntry[]): Promise<void>
  /**
   * Encrypts the body into the copy of `key`, replacing the one before. When `signal` aborts, the
   * write stops, closes the body and rejects, leaving the copy before as it was.
   */
  write(key: string, body: AsyncIterable<Uint8Array>, signal?: AbortSignal): Promise<void>
  remove(key: string): Promise<void>
}
