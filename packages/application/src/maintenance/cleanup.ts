import { MAINTENANCE_BATCH, maintenanceCutoffs } from '@app/domain'
import { purgeOldAuditEntries } from '../audit/index.js'
import { purgeExpiredUploadLinks } from '../media/index.js'
import { purgeDispatchedEvents, purgeOldNotifications } from '../notifications/index.js'
import { purgeBulkImportRows } from '../posts/index.js'
import { purgeEndedShareLinks } from '../sharing/index.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { Logger } from '../ports/logger.js'
import type { MaintenanceRemoved } from '../ports/maintenance-runs.js'
import type { ExclusiveLock } from '../ports/media-processing.js'
import type { Storage } from '../ports/storage.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { removeOrphanFiles } from './orphans.js'

// `maintenance.cleanup` (plan 11 Task 3, P5), every night at 04:15 in Rome: what nobody needs
// any more goes, each kind with its own time (`MAINTENANCE_KEEP`) and through the public
// functions of the module that owns it, never its tables. The system scope only lists the
// agencies and cleans the platform's own rows; each agency is cleaned in its own scope, one
// entry per transaction, so an entry that fails takes nothing else with it. Every run is a row
// of `maintenance_runs` with what each entry removed. The clean-ups that already exist
// (`identity.retention`, `posts.drafts_cleanup`, `media.publish_copies_cleanup`,
// `media.uploads_cleanup`) stay where they are.

export interface MaintenanceCleanupDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  storage: Pick<Storage, 'list' | 'delete'>
  logger: Logger
  /** The installation's lock (ADR 021): with more workers, one run at a time */
  lock: ExclusiveLock
}

export interface MaintenanceCleanupReport {
  /** false: another worker holds the run */
  ran: boolean
  removed: Record<string, MaintenanceRemoved>
  /** the entries that failed somewhere (`notifications`, `orphan_files`…) */
  failed: string[]
}

export const MAINTENANCE_CLEANUP_LOCK = 'maintenance.cleanup'
/**
 * Batches of one entry, agency and night: a batch that comes back full runs again, in its own
 * transaction, so a busy agency (an autosave writes an entry) or the first night after the update
 * catches up; past this, the rest waits for the next night.
 */
export const MAINTENANCE_MAX_BATCHES = 40

type Step = (tx: Tx, now: Date) => Promise<Record<string, number>>

/** Each agency's entries, in its own scope. */
const AGENCY_STEPS: Record<string, (organizationId: string) => Step> = {
  notifications: (o) => (tx, now) => purgeOldNotifications(tx, o, now),
  audit: (o) => async (tx) => ({ audit: await purgeOldAuditEntries(tx, o) }),
  share_links: (o) => async (tx, now) => ({ share_links: await purgeEndedShareLinks(tx, o, now) }),
  bulk_import_rows: (o) => async (tx, now) => ({
    bulk_import_rows: await purgeBulkImportRows(tx, o, now),
  }),
  upload_links: (o) => async (tx, now) => ({
    upload_links: await purgeExpiredUploadLinks(tx, o, now),
  }),
}

/** The platform's own rows, in the system scope. */
const PLATFORM_STEPS: Record<string, Step> = {
  notifications: (tx, now) => purgeOldNotifications(tx, null, now),
  audit: async (tx) => ({ audit: await purgeOldAuditEntries(tx, null) }),
  outbox: async (tx, now) => ({ outbox: await purgeDispatchedEvents(tx, now) }),
}

export async function runMaintenanceCleanup(
  deps: MaintenanceCleanupDeps,
): Promise<MaintenanceCleanupReport> {
  const run = await deps.lock.tryRun(MAINTENANCE_CLEANUP_LOCK, () => cleanUp(deps))
  if (!run.acquired) return { ran: false, removed: {}, failed: [] }
  if (run.value.failed.length > 0)
    throw new Error(`maintenance clean-up failed: ${run.value.failed.join(', ')}`)
  return run.value
}

async function cleanUp(deps: MaintenanceCleanupDeps): Promise<MaintenanceCleanupReport> {
  const now = deps.clock.now()
  const system = <T>(reason: string, fn: (tx: Tx) => Promise<T>) =>
    deps.uow.runAsSystem(`maintenance.cleanup: ${reason}`, fn)
  const id = deps.ids.newId()
  await system('run started', (tx) => tx.maintenanceRuns.start({ id, startedAt: now }))

  const removed: Record<string, MaintenanceRemoved> = {}
  const failed = new Set<string>()
  const add = (counts: Record<string, number>) => {
    for (const [name, rows] of Object.entries(counts))
      removed[name] = { ...removed[name], rows: (removed[name]?.rows ?? 0) + rows }
  }
  const attempt = async (name: string, where: object, fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (err) {
      failed.add(name)
      deps.logger.error({ ...where, entry: name, err }, 'maintenance clean-up entry failed')
    }
  }

  let organizations: { id: string }[] = []
  await attempt('agencies', {}, async () => {
    organizations = await system('agencies', (tx) => tx.organizations.listAll())
  })
  /** One entry's batches until one is not full. */
  const drain = async (batch: () => Promise<Record<string, number>>) => {
    for (let i = 0; i < MAINTENANCE_MAX_BATCHES; i += 1) {
      const counts = await batch()
      add(counts)
      if (Object.values(counts).every((n) => n < MAINTENANCE_BATCH)) return
    }
  }
  for (const { id: organizationId } of organizations)
    for (const [name, step] of Object.entries(AGENCY_STEPS))
      await attempt(name, { organizationId }, () =>
        drain(() =>
          deps.uow.run({ organizationId, userId: null }, (tx) => step(organizationId)(tx, now)),
        ),
      )
  for (const [name, step] of Object.entries(PLATFORM_STEPS))
    await attempt(name, {}, () => drain(() => system(name, (tx) => step(tx, now))))
  await attempt('orphan_files', {}, async () => {
    const orphans = await removeOrphanFiles(deps, maintenanceCutoffs(now).orphanFilesBefore)
    removed['orphan_files'] = { rows: orphans.files, bytes: orphans.bytes }
    if (orphans.failed > 0) throw new Error(`${String(orphans.failed)} files not checked`)
  })

  const list = [...failed]
  await system('run finished', (tx) =>
    tx.maintenanceRuns.finish(id, {
      finishedAt: deps.clock.now(),
      status: list.length > 0 ? 'failed' : 'done',
      removed,
      errorText: list.length > 0 ? `Non riuscite: ${list.join(', ')}` : null,
    }),
  )
  deps.logger.info({ removed, failed: list }, 'maintenance clean-up done')
  return { ran: true, removed, failed: list }
}
