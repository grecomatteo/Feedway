import type { BackupRunRecord, BackupsRepository, IdGenerator } from '@app/application'
import type { BackupErrorCode, BackupKind, BackupRunStatus } from '@app/domain'
import { and, asc, desc, eq, gt, isNull, max, ne, or } from 'drizzle-orm'
import type { DbExecutor } from '../client.js'
import type { TxContext } from '../tx-context.js'
import { backupInstallation, backupRequests, backupRuns, restoreChecks } from './schema.js'

function assertSystem(ctx: TxContext): void {
  if (ctx.kind !== 'system') throw new Error('the backup runs only in the system scope')
}

type Row = typeof backupRuns.$inferSelect

const recordOf = (r: Row): BackupRunRecord => ({
  id: r.id,
  kind: r.kind as BackupKind,
  status: r.status as BackupRunStatus,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  dumpBytes: r.dumpBytes,
  libraryBytes: r.libraryBytes,
  libraryFiles: r.libraryFiles,
  verified: r.verified,
  errorCode: r.errorCode as BackupErrorCode | null,
  errorText: r.errorText,
  freeBytes: r.freeBytes,
  totalBytes: r.totalBytes,
})

export function drizzleBackups(
  db: DbExecutor,
  ids: IdGenerator,
  ctx: TxContext,
): BackupsRepository {
  return {
    async startRun({ kind, at }) {
      assertSystem(ctx)
      const id = ids.newId()
      await db.insert(backupRuns).values({ id, kind, startedAt: at, status: 'running' })
      return id
    },

    async finishRun(id, end) {
      assertSystem(ctx)
      await db.update(backupRuns).set(end).where(eq(backupRuns.id, id))
    },

    async failRunning(at) {
      assertSystem(ctx)
      const rows = await db
        .update(backupRuns)
        .set({ status: 'failed', finishedAt: at, errorCode: 'interrupted', errorText: null })
        .where(eq(backupRuns.status, 'running'))
        .returning({ id: backupRuns.id })
      return rows.length
    },

    async takeRequests(at) {
      assertSystem(ctx)
      const rows = await db
        .update(backupRequests)
        .set({ takenAt: at })
        .where(isNull(backupRequests.takenAt))
        .returning({ id: backupRequests.id })
      return rows.length
    },

    async lastScheduledStart() {
      assertSystem(ctx)
      const [row] = await db
        .select({ at: max(backupRuns.startedAt) })
        .from(backupRuns)
        .where(
          and(
            eq(backupRuns.kind, 'scheduled'),
            // a night cut by a restart is made again when the service is back
            or(isNull(backupRuns.errorCode), ne(backupRuns.errorCode, 'interrupted')),
          ),
        )
      return row?.at ?? null
    },

    async latestRuns(limit) {
      assertSystem(ctx)
      const rows = await db
        .select()
        .from(backupRuns)
        .orderBy(desc(backupRuns.startedAt))
        .limit(limit)
      return rows.map(recordOf)
    },

    async lastOkAt() {
      assertSystem(ctx)
      const [row] = await db
        .select({ at: max(backupRuns.finishedAt) })
        .from(backupRuns)
        .where(eq(backupRuns.status, 'ok'))
      return row?.at ?? null
    },

    async installedAt() {
      assertSystem(ctx)
      const [row] = await db
        .select({ at: backupInstallation.installedAt })
        .from(backupInstallation)
        .limit(1)
      return row?.at ?? null
    },

    async failedSince(since) {
      assertSystem(ctx)
      const rows = await db
        .select()
        .from(backupRuns)
        .where(and(eq(backupRuns.status, 'failed'), gt(backupRuns.finishedAt, since)))
        .orderBy(asc(backupRuns.finishedAt))
      return rows.map(recordOf)
    },

    async lastOkRun() {
      assertSystem(ctx)
      const [row] = await db
        .select()
        .from(backupRuns)
        .where(eq(backupRuns.status, 'ok'))
        .orderBy(desc(backupRuns.finishedAt))
        .limit(1)
      return row ? recordOf(row) : null
    },

    async request({ requestedBy, at }) {
      assertSystem(ctx)
      // the unique index on the open request: a second one is no error, nothing is added
      const rows = await db
        .insert(backupRequests)
        .values({ id: ids.newId(), requestedBy, requestedAt: at })
        .onConflictDoNothing()
        .returning({ id: backupRequests.id })
      return rows.length > 0
    },

    async openRequest() {
      assertSystem(ctx)
      const [row] = await db
        .select({ requestedAt: backupRequests.requestedAt })
        .from(backupRequests)
        .where(isNull(backupRequests.takenAt))
        .orderBy(asc(backupRequests.requestedAt))
        .limit(1)
      return row ?? null
    },

    async lastRestoreCheck() {
      assertSystem(ctx)
      const [row] = await db
        .select({
          checkedAt: restoreChecks.checkedAt,
          status: restoreChecks.status,
          tablesChecked: restoreChecks.tablesChecked,
        })
        .from(restoreChecks)
        .orderBy(desc(restoreChecks.checkedAt))
        .limit(1)
      return row
        ? {
            checkedAt: row.checkedAt,
            status: row.status as 'ok' | 'failed',
            tablesChecked: row.tablesChecked,
          }
        : null
    },
  }
}
