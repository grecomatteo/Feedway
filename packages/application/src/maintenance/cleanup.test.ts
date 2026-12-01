import { expect, test } from 'vitest'
import { MAINTENANCE_BATCH } from '@app/domain'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { runMaintenanceCleanup } from './cleanup.js'

// The run's bookkeeping (plan 11 Task 3): an entry that fails takes nothing else with it, the
// row says which, and the job fails at the end to be retried; another worker's run is left alone.

const NOW = new Date('2027-03-10T03:15:00Z')
const silent = { debug() {}, info() {}, warn() {}, error() {} } as never

function fakes(failing: string | null) {
  const runs: { id: string; status?: string; errorText?: string | null; removed?: object }[] = []
  const calls: string[] = []
  const count = (name: string) => () => {
    calls.push(name)
    if (name === failing) return Promise.reject(new Error('boom'))
    return Promise.resolve(name === 'notifications' ? { notifications: 2, deliveries: 1 } : 3)
  }
  const tx = {
    organizations: { listAll: () => Promise.resolve([{ id: 'a' }, { id: 'b' }]) },
    notifications: { purgeOld: count('notifications') },
    audit: { purgeOld: count('audit') },
    shareLinks: { purgeEnded: count('share_links') },
    bulkImports: { clearRowsFinishedBefore: count('bulk_import_rows') },
    uploadLinks: { purgeExpired: count('upload_links') },
    outbox: { purgeDispatched: count('outbox') },
    maintenanceRuns: {
      start: (r: { id: string }) => Promise.resolve(void runs.push({ id: r.id })),
      finish: (id: string, end: object) =>
        Promise.resolve(void Object.assign(runs.find((r) => r.id === id) ?? {}, end)),
    },
  } as unknown as Tx
  const uow = {
    run: <T>(_s: unknown, fn: (t: Tx) => Promise<T>) => fn(tx),
    runAsSystem: <T>(_r: string, fn: (t: Tx) => Promise<T>) => fn(tx),
  } as unknown as UnitOfWork
  const deps = {
    uow,
    clock: { now: () => NOW },
    ids: { newId: () => 'run-1' },
    storage: { list: () => Promise.resolve([]), delete: () => Promise.resolve() },
    logger: silent,
    lock: {
      tryRun: async <T>(_n: string, fn: () => Promise<T>) => ({
        acquired: true as const,
        value: await fn(),
      }),
    },
  }
  return { deps, runs, calls }
}

test('every entry runs for every agency and the platform, and the row counts them', async () => {
  const { deps, runs } = fakes(null)
  const report = await runMaintenanceCleanup(deps)
  expect(report.failed).toEqual([])
  expect(report.removed).toEqual({
    notifications: { rows: 6 },
    deliveries: { rows: 3 },
    audit: { rows: 9 },
    share_links: { rows: 6 },
    bulk_import_rows: { rows: 6 },
    upload_links: { rows: 6 },
    outbox: { rows: 3 },
    orphan_files: { rows: 0, bytes: 0 },
  })
  expect(runs).toEqual([
    { id: 'run-1', status: 'done', errorText: null, removed: report.removed, finishedAt: NOW },
  ])
})

test('an entry that fails stops nothing else; the row is failed and the job is retried', async () => {
  const { deps, runs, calls } = fakes('audit')
  await expect(runMaintenanceCleanup(deps)).rejects.toThrow('maintenance clean-up failed: audit')
  // both agencies and the platform still had every other entry
  expect(calls.filter((c) => c === 'share_links')).toHaveLength(2)
  expect(calls.filter((c) => c === 'outbox')).toHaveLength(1)
  expect(runs[0]).toMatchObject({ status: 'failed', errorText: 'Non riuscite: audit' })
})

test('with another worker holding the run, nothing happens', async () => {
  const { deps, runs } = fakes(null)
  const report = await runMaintenanceCleanup({
    ...deps,
    lock: { tryRun: () => Promise.resolve({ acquired: false as const }) },
  })
  expect(report.ran).toBe(false)
  expect(runs).toEqual([])
})

test('a full batch runs again until one is not full', async () => {
  const { deps } = fakes(null)
  let left = 3
  const uow = deps.uow as unknown as {
    run: (s: unknown, fn: (t: Tx) => Promise<unknown>) => unknown
  }
  const base = uow.run
  uow.run = (s, fn) =>
    base(s, (t) =>
      fn({
        ...t,
        audit: {
          purgeOld: () => Promise.resolve(left-- > 0 ? MAINTENANCE_BATCH : 7),
        },
      } as unknown as Tx),
    )
  const report = await runMaintenanceCleanup(deps)
  // agency a: three full batches and one of 7; agency b: 7; the platform's 3
  expect(report.removed['audit']?.rows).toBe(3 * MAINTENANCE_BATCH + 7 + 7 + 3)
})
