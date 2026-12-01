import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { dispatchNotifications, watchBackup, type BackupWatchDeps } from '@app/application'
import { createAdvisoryLock, type Runtime } from '@app/infrastructure'
import { seed, startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime, handlerDeps, recordingQueue } from '../../tests/accounts-jobs.js'
import { testClock } from '../../tests/publishing.js'
import { notifyDeps } from '../handlers/notify.js'

// The web's watch over the backup (plan 11 P2): an alarm for each failed run, one when no run
// has been good for 26 hours, none on a new install in its first 26 hours, never one a minute.

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client

const HOUR = 3600_000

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
  await admin.query('delete from system_heartbeats')
  await admin.query('delete from backup_runs')
  await admin.query('delete from notification_deliveries')
  await admin.query('delete from notifications')
  await admin.query('delete from outbox_events')
})

function watch(at: Date): BackupWatchDeps & { clock: ReturnType<typeof testClock> } {
  return {
    uow: runtime.uow,
    clock: testClock(at),
    lock: createAdvisoryLock(runtime.pool),
    logger: runtime.logger,
    timeZone: 'Europe/Rome',
  }
}

async function run(status: 'ok' | 'failed', finishedAt: Date): Promise<void> {
  await admin.query(
    `insert into backup_runs (id, kind, started_at, finished_at, status, error_code)
     values (gen_random_uuid(), 'scheduled', $1, $1, $2, $3)`,
    [finishedAt, status, status === 'failed' ? 'dump_failed' : null],
  )
}

async function backupBeat(since: Date): Promise<void> {
  await admin.query(
    `insert into system_heartbeats (process, instance, last_beat_at, created_at)
     values ('backup', 'backup-1', now(), $1)`,
    [since],
  )
}

async function alarms(): Promise<{ reason: string }[]> {
  const { rows } = await admin.query<{ reason: string }>(
    `select payload->>'reason' as reason from outbox_events
      where type = 'system.backup_failed' order by created_at`,
  )
  return rows
}

/** The alarms were written that long ago: the outbox stamps them with the database's clock. */
const age = (ms: number) =>
  admin.query(`update outbox_events set created_at = created_at - $1::interval`, [
    `${String(ms / 1000)} seconds`,
  ])

test('a failed run is told once, and reaches the platform admin', async () => {
  const now = new Date()
  await run('ok', new Date(now.getTime() - 25 * HOUR))
  await run('failed', new Date(now.getTime() - 5 * 60_000))
  const w = watch(now)
  expect(await watchBackup(w)).toMatchObject({ outcome: 'alarm', failed: 1, missing: false })
  w.clock.set(new Date(now.getTime() + 60_000))
  expect(await watchBackup(w)).toMatchObject({ outcome: 'quiet', failed: 0 })
  expect(await alarms()).toEqual([{ reason: 'failed' }])

  const dispatch = notifyDeps({ ...handlerDeps(runtime, recordingQueue()), clock: w.clock })
  expect(await dispatchNotifications(dispatch)).toMatchObject({ events: 1, notifications: 1 })
  const { rows } = await admin.query<{ kind: string; email: string }>(
    `select n.kind, u.email from notifications n join users u on u.id = n.user_id`,
  )
  expect(rows).toEqual([{ kind: 'system.backup_failed', email: 'eva@example.org' }])
})

test('a good run says nothing', async () => {
  const now = new Date()
  await run('ok', new Date(now.getTime() - 2 * HOUR))
  await backupBeat(new Date(now.getTime() - 30 * 24 * HOUR))
  expect(await watchBackup(watch(now))).toMatchObject({ outcome: 'quiet' })
  expect(await alarms()).toEqual([])
})

test('no good run for 26 hours: one alarm, then one a day while it lasts', async () => {
  const now = new Date()
  await run('ok', new Date(now.getTime() - 27 * HOUR))
  const w = watch(now)
  expect(await watchBackup(w)).toMatchObject({ outcome: 'alarm', missing: true })
  w.clock.set(new Date(now.getTime() + 60_000))
  expect(await watchBackup(w)).toMatchObject({ outcome: 'quiet' })
  // a day later, the backup still silent
  await age(27 * HOUR)
  expect(await watchBackup(w)).toMatchObject({ outcome: 'alarm', missing: true })
  expect(await alarms()).toEqual([{ reason: 'missing' }, { reason: 'missing' }])
})

test('a new install is not alarmed in the first 26 hours of its backup service', async () => {
  const now = new Date()
  expect(await watchBackup(watch(now))).toMatchObject({ outcome: 'quiet' })
  await backupBeat(new Date(now.getTime() - 3 * HOUR))
  expect(await watchBackup(watch(now))).toMatchObject({ outcome: 'quiet' })
  await admin.query('delete from system_heartbeats')
  await backupBeat(new Date(now.getTime() - 27 * HOUR))
  expect(await watchBackup(watch(now))).toMatchObject({ outcome: 'alarm', missing: true })
})

test('three failed nights are three alarms, not more', async () => {
  const now = new Date()
  await run('ok', new Date(now.getTime() - 25 * HOUR))
  // each night fails, and the watch looks every hour; time goes by moving the rows back
  for (let night = 0; night < 3; night += 1) {
    await run('failed', now)
    for (let hour = 0; hour < 24; hour += 1) {
      await watchBackup(watch(now))
      await age(HOUR)
      await admin.query(
        `update backup_runs set started_at = started_at - interval '1 hour', finished_at = finished_at - interval '1 hour'`,
      )
    }
  }
  expect(await alarms()).toEqual([{ reason: 'failed' }, { reason: 'failed' }, { reason: 'failed' }])
}, 60_000)

test('two webs at once write one alarm', async () => {
  const now = new Date()
  await run('failed', new Date(now.getTime() - 60_000))
  const reports = await Promise.all([watchBackup(watch(now)), watchBackup(watch(now))])
  expect(reports.map((r) => r.outcome).sort()).toEqual(['alarm', 'busy'])
  expect(await alarms()).toHaveLength(1)
})
