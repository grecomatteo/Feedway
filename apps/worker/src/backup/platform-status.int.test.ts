import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import {
  SYSTEM_PLATFORM_ACTOR,
  createMediaHostWatch,
  dispatchNotifications,
  getPlatformStatus,
  requestBackup,
  watchDisk,
  type DiskWatchDeps,
  type MediaHostAddress,
} from '@app/application'
import type { DiskUsage } from '@app/domain'
import { createAdvisoryLock, type Runtime } from '@app/infrastructure'
import { seed, startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime, handlerDeps, recordingQueue } from '../../tests/accounts-jobs.js'
import { testClock } from '../../tests/publishing.js'
import { notifyDeps } from '../handlers/notify.js'

// Piattaforma → Stato (plan 11 Task 5): what the page reads, «Fai un backup adesso» one at a
// time, and the web's watch over the disk (P8): one alarm past 90%, none between 85% and 90%,
// one when back under 85%.

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client

const GB = 1024 ** 3
const HOUR = 3600_000
const DAY = 24 * HOUR
const usage = (usedPercent: number): DiskUsage => ({
  totalBytes: 100 * GB,
  freeBytes: (100 - usedPercent) * GB,
})

beforeAll(async () => {
  tdb = await startTestDatabase()
  mock = await startMetaMock()
  runtime = await accountsRuntime(tdb, mock)
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  const platformAdmin = await seed(tdb.runtimeUrl, (s) =>
    s.user({ name: 'Eva Piattaforma', email: 'eva@example.org' }),
  )
  await admin.query("update users set platform_role = 'admin' where id = $1", [platformAdmin])
}, 120_000)

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await mock.stop()
  await tdb.stop()
})

beforeEach(async () => {
  for (const table of [
    'system_heartbeats',
    'backup_runs',
    'backup_requests',
    'restore_checks',
    'maintenance_runs',
    'notification_deliveries',
    'notifications',
    'outbox_events',
  ])
    await admin.query(`delete from ${table}`)
  await admin.query('update backup_installation set installed_at = $1', [
    new Date(Date.now() - 10 * DAY),
  ])
})

function diskWatch(at: Date, disk: { now: DiskUsage | null }): DiskWatchDeps {
  return {
    uow: runtime.uow,
    clock: testClock(at),
    lock: createAdvisoryLock(runtime.pool),
    logger: runtime.logger,
    disk: { measure: () => Promise.resolve(disk.now) },
  }
}

async function diskAlarms(): Promise<string[]> {
  const { rows } = await admin.query<{ type: string }>(
    `select type from outbox_events where type like 'system.disk_%' order by created_at, id`,
  )
  return rows.map((r) => r.type)
}

test('the disk past 90% is told once, then once back under 85%', async () => {
  const now = new Date()
  const disk = { now: usage(50) as DiskUsage | null }
  const w = diskWatch(now, disk)
  expect(await watchDisk(w)).toEqual({ outcome: 'same' })
  disk.now = usage(91)
  expect(await watchDisk(w)).toEqual({ outcome: 'low' })
  // between 85 and 100, as it goes up and down: nothing new
  for (const used of [89, 91, 95, 86, 90, 85]) {
    disk.now = usage(used)
    expect(await watchDisk(w)).toEqual({ outcome: 'same' })
  }
  disk.now = usage(84)
  expect(await watchDisk(w)).toEqual({ outcome: 'ok' })
  disk.now = usage(80)
  expect(await watchDisk(w)).toEqual({ outcome: 'same' })
  // and full again: a new alarm
  disk.now = usage(93)
  expect(await watchDisk(w)).toEqual({ outcome: 'low' })
  expect(await diskAlarms()).toEqual(['system.disk_low', 'system.disk_ok', 'system.disk_low'])
})

test('a disk that cannot be measured says nothing', async () => {
  expect(await watchDisk(diskWatch(new Date(), { now: null }))).toEqual({ outcome: 'unmeasured' })
  expect(await diskAlarms()).toEqual([])
})

test('two webs at once write one alarm', async () => {
  const disk = { now: usage(95) }
  const reports = await Promise.all([
    watchDisk(diskWatch(new Date(), disk)),
    watchDisk(diskWatch(new Date(), disk)),
  ])
  // the second either finds the lock taken or, a moment later, the alarm already written
  expect([
    ['busy', 'low'],
    ['low', 'same'],
  ]).toContainEqual(reports.map((r) => r.outcome).sort())
  expect(await diskAlarms()).toEqual(['system.disk_low'])
})

test('some addresses of the files silent for 3 minutes are told once, then once all back', async () => {
  const addresses = (...up: boolean[]): MediaHostAddress[] =>
    up.map((ok, i) => ({ address: `192.0.2.${String(i + 1)}`, ok }))
  let now: MediaHostAddress[] | null = addresses(true, true, true)
  const watchOf = () =>
    createMediaHostWatch({
      uow: runtime.uow,
      clock: testClock(),
      lock: createAdvisoryLock(runtime.pool),
      logger: runtime.logger,
      probe: { measure: () => Promise.resolve(now) },
    })
  const watch = watchOf()
  const rounds = async (n: number, run = watch) => {
    const outcomes: string[] = []
    for (let i = 0; i < n; i += 1) outcomes.push((await run()).outcome)
    return outcomes
  }
  expect(await rounds(4)).toEqual(['same', 'same', 'same', 'same'])
  // a restart of two minutes is no outage
  now = addresses(false, false, false)
  expect(await rounds(2)).toEqual(['same', 'same'])
  now = addresses(true, true, true)
  expect(await rounds(1)).toEqual(['same'])
  now = addresses(false, false, true)
  expect(await rounds(2)).toEqual(['same', 'same'])
  // a round that measured nothing says nothing, and does not start the count again
  now = null
  expect(await rounds(1)).toEqual(['unmeasured'])
  now = addresses(false, true, true)
  expect(await rounds(2)).toEqual(['down', 'same'])
  // a web started again does not tell it twice
  expect(await rounds(4, watchOf())).toEqual(['same', 'same', 'same', 'same'])
  now = addresses(true, true, true)
  expect(await rounds(4)).toEqual(['same', 'same', 'up', 'same'])
  // the name that leads nowhere is an outage too
  now = []
  expect(await rounds(3)).toEqual(['same', 'same', 'down'])
  const { rows } = await admin.query<{ type: string; failing: number; total: number }>(
    `select type, (payload->>'failing')::int as failing, (payload->>'total')::int as total
       from outbox_events where type like 'system.media_host_%' order by created_at, id`,
  )
  expect(rows).toEqual([
    { type: 'system.media_host_down', failing: 1, total: 3 },
    { type: 'system.media_host_up', failing: 0, total: 3 },
    { type: 'system.media_host_down', failing: 0, total: 0 },
  ])
})

test('the alarm reaches the platform admin', async () => {
  const now = new Date()
  await watchDisk(diskWatch(now, { now: usage(95) }))
  const dispatch = notifyDeps({
    ...handlerDeps(runtime, recordingQueue()),
    clock: testClock(now),
  })
  expect(await dispatchNotifications(dispatch)).toMatchObject({ events: 1, notifications: 1 })
  const { rows } = await admin.query<{ kind: string; email: string; used: number }>(
    `select n.kind, u.email, (n.payload->>'usedPercent')::int as used
       from notifications n join users u on u.id = n.user_id`,
  )
  expect(rows).toEqual([{ kind: 'system.disk_low', email: 'eva@example.org', used: 95 }])
})

const status = (at: Date, media: DiskUsage | null = usage(40), timeZone = 'Europe/Rome') =>
  getPlatformStatus(
    {
      uow: runtime.uow,
      clock: testClock(at),
      disk: { measure: () => Promise.resolve(media) },
      timeZone,
    },
    SYSTEM_PLATFORM_ACTOR,
  )

async function run(input: {
  status: 'ok' | 'failed' | 'running'
  startedAt: Date
  errorCode?: string
  free?: number
  total?: number
}): Promise<void> {
  const running = input.status === 'running'
  await admin.query(
    `insert into backup_runs (id, kind, started_at, finished_at, status, error_code,
                              dump_bytes, library_files, verified, free_bytes, total_bytes)
     values (gen_random_uuid(), 'scheduled', $1, $2, $3, $4, 1400000000, 120, $5, $6, $7)`,
    [
      input.startedAt,
      running ? null : new Date(input.startedAt.getTime() + 60_000),
      input.status,
      input.errorCode ?? null,
      running ? null : input.status === 'ok',
      input.free ?? null,
      input.total ?? null,
    ],
  )
}

test('a fresh install: never a backup, the times of the night, one disk', async () => {
  const now = new Date('2026-12-02T10:00:00Z')
  const s = await status(now)
  expect(s.workers).toEqual([])
  expect(s.backup).toMatchObject({
    state: 'never',
    lastOk: null,
    lastFailed: null,
    running: null,
    request: null,
    service: null,
    restoreCheck: { state: 'never', last: null },
  })
  // 03:10 and 04:15 of tomorrow in Rome
  expect(s.backup.nextAt.toISOString()).toBe('2026-12-03T02:10:00.000Z')
  expect(s.cleanup).toMatchObject({ last: null, running: false, freedBytes: 0 })
  expect(s.cleanup.nextAt.toISOString()).toBe('2026-12-03T03:15:00.000Z')
  expect(s.disks.map((d) => [d.kind, d.level])).toEqual([['shared', 'ok']])
})

test('the backup late, failed or running, and the disks as the last run saw them', async () => {
  const now = new Date()
  await run({ status: 'ok', startedAt: new Date(now.getTime() - 3 * DAY) })
  let s = await status(now)
  expect(s.backup.state).toBe('late')
  expect(s.backup.lastOk?.dumpBytes).toBe(1_400_000_000)

  await run({
    status: 'failed',
    startedAt: new Date(now.getTime() - DAY),
    errorCode: 'encrypt_failed',
    free: 10 * GB,
    total: 200 * GB,
  })
  s = await status(now)
  expect(s.backup.state).toBe('failed')
  expect(s.backup.lastFailed?.errorCode).toBe('encrypt_failed')
  // BACKUP_DIR on another disk: two rows, the second as the run saw it
  expect(s.disks.map((d) => [d.kind, d.level])).toEqual([
    ['media', 'ok'],
    ['backup', 'danger'],
  ])

  // a run under way keeps the outcome of the last that ended
  await run({ status: 'running', startedAt: new Date(now.getTime() - 60_000) })
  s = await status(now)
  expect(s.backup.state).toBe('failed')
  expect(s.backup.running).not.toBeNull()
})

test('the monthly test with the key is reminded after 35 days', async () => {
  const now = new Date()
  await admin.query(
    `insert into restore_checks (id, checked_at, status, dump_name, tables_checked)
     values (gen_random_uuid(), $1, 'ok', 'feedway-x.dump.age', 12)`,
    [new Date(now.getTime() - 36 * DAY)],
  )
  expect((await status(now)).backup.restoreCheck.state).toBe('due')
})

test('the last clean-up and what it freed', async () => {
  const now = new Date()
  await admin.query(
    `insert into maintenance_runs (id, started_at, finished_at, status, removed) values
       (gen_random_uuid(), $1, $2, 'done',
        '{"notifications":{"rows":40},"orphan_files":{"rows":3,"bytes":412000000}}')`,
    [new Date(now.getTime() - 6 * HOUR), new Date(now.getTime() - 6 * HOUR + 60_000)],
  )
  const s = await status(now)
  expect(s.cleanup.last?.status).toBe('done')
  expect(s.cleanup.freedBytes).toBe(412_000_000)
})

test('a clean-up cut off hours ago failed; one just started is under way', async () => {
  const now = new Date()
  await admin.query(
    `insert into maintenance_runs (id, started_at, status, removed)
     values (gen_random_uuid(), $1, 'running', '{}')`,
    [new Date(now.getTime() - 7 * HOUR)],
  )
  let s = await status(now)
  expect(s.cleanup).toMatchObject({ running: false, last: { status: 'failed' } })
  await admin.query(
    `insert into maintenance_runs (id, started_at, status, removed)
     values (gen_random_uuid(), $1, 'running', '{}')`,
    [new Date(now.getTime() - 60_000)],
  )
  s = await status(now)
  expect(s.cleanup).toMatchObject({ running: true, last: { status: 'failed' } })
})

test('the clean-up runs in Italian time whatever TZ_DEFAULT says', async () => {
  const now = new Date('2026-12-02T10:00:00Z')
  const s = await status(now, usage(40), 'America/New_York')
  expect(s.cleanup.nextAt.toISOString()).toBe('2026-12-03T03:15:00.000Z')
  // the backup follows TZ_DEFAULT: 03:10 in New York
  expect(s.backup.nextAt.toISOString()).toBe('2026-12-03T08:10:00.000Z')
})

test('«Fai un backup adesso»: one open request at a time, with its entry in the log', async () => {
  const now = new Date()
  const deps = { uow: runtime.uow, clock: testClock(now) }
  await requestBackup(deps, SYSTEM_PLATFORM_ACTOR)
  await expect(requestBackup(deps, SYSTEM_PLATFORM_ACTOR)).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  expect((await status(now)).backup.request?.requestedAt.getTime()).toBe(now.getTime())
  // two at the same instant: one row
  await admin.query('delete from backup_requests')
  const both = await Promise.allSettled([
    requestBackup(deps, SYSTEM_PLATFORM_ACTOR),
    requestBackup(deps, SYSTEM_PLATFORM_ACTOR),
  ])
  expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  const { rows } = await admin.query<{ n: number }>(
    'select count(*)::int as n from backup_requests where taken_at is null',
  )
  expect(rows[0]?.n).toBe(1)
  // taken by the service: while its run goes, a new one is refused; after, it can be asked
  await admin.query('update backup_requests set taken_at = now()')
  await run({ status: 'running', startedAt: now })
  await expect(requestBackup(deps, SYSTEM_PLATFORM_ACTOR)).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  await admin.query("update backup_runs set status = 'ok', finished_at = now()")
  await requestBackup(deps, SYSTEM_PLATFORM_ACTOR)
  const log = await admin.query<{ n: number }>(
    "select count(*)::int as n from audit_log where action = 'platform.backup_requested'",
  )
  expect(log.rows[0]?.n).toBe(3)
})
