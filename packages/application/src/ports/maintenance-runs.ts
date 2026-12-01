// The runs of the night's general clean-up (`maintenance.cleanup`, plan 11 Task 3, P5): the
// platform's own rows, no agency; written and read only in the system scope. The page
// Piattaforma → Stato reads them (Task 5).

export const MAINTENANCE_RUN_STATUSES = ['running', 'done', 'failed'] as const
export type MaintenanceRunStatus = (typeof MAINTENANCE_RUN_STATUSES)[number]

/** What one entry of the clean-up removed: rows, and bytes for the files. */
export interface MaintenanceRemoved {
  rows: number
  bytes?: number
}

export interface MaintenanceRunRecord {
  id: string
  startedAt: Date
  finishedAt: Date | null
  status: MaintenanceRunStatus
  /** by entry (`notifications`, `audit`, `orphan_files`…) */
  removed: Record<string, MaintenanceRemoved>
  /** the entries that failed, and why: a message for the administrator, never a secret */
  errorText: string | null
}

export interface MaintenanceRunsRepository {
  start(run: { id: string; startedAt: Date }): Promise<void>
  finish(
    id: string,
    end: {
      finishedAt: Date
      status: Exclude<MaintenanceRunStatus, 'running'>
      removed: Record<string, MaintenanceRemoved>
      errorText: string | null
    },
  ): Promise<void>
  /** The newest runs first, `limit` at most. */
  latest(limit: number): Promise<MaintenanceRunRecord[]>
}
