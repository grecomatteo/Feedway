import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createLogger } from '../logging/logger.js'
import { startTestDatabase } from '../testing/index.js'
import type { TestDatabase } from '../testing/index.js'
import { runMigrations } from './migrate.js'

let tdb: TestDatabase
beforeAll(async () => {
  tdb = await startTestDatabase()
}, 120_000)
afterAll(async () => {
  await tdb.stop()
})

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

test('runtime role can read and write settings', async () => {
  await withClient(tdb.runtimeUrl, async (c) => {
    await c.query(`insert into settings(key, value) values ('k', '{"a":1}')`)
    const res = await c.query<{ value: unknown }>(`select value from settings where key='k'`)
    expect(res.rows[0]?.value).toEqual({ a: 1 })
  })
})

test('runtime role cannot create tables', async () => {
  await expect(
    withClient(tdb.runtimeUrl, (c) => c.query('create table x(id int)')),
  ).rejects.toThrow(/permission denied/)
})

test('runtime role can read the queue tables but not create objects there', async () => {
  await withClient(tdb.runtimeUrl, async (c) => {
    const res = await c.query('select count(*) from pgboss.queue')
    expect(res.rowCount).toBe(1)
  })
  await expect(
    withClient(tdb.runtimeUrl, (c) => c.query('create table pgboss.x(id int)')),
  ).rejects.toThrow(/permission denied/)
})

test('migrations are idempotent', async () => {
  await expect(
    runMigrations({
      migratorUrl: tdb.migratorUrl,
      runtimeRole: 'app_runtime',
      logger: createLogger({ service: 'migrate', level: 'error' }),
    }),
  ).resolves.toBeUndefined()
})

test('a queue that exists takes the options of its definition again (ADR 021)', async () => {
  const expiry = () =>
    withClient(tdb.migratorUrl, async (c) => {
      const res = await c.query<{ expire_seconds: number }>(
        `select expire_seconds from pgboss.queue where name = 'media.process'`,
      )
      return res.rows[0]?.expire_seconds
    })
  expect(await expiry()).toBe(2 * 3600 + 15 * 60)
  // as a queue created before the option was there
  await withClient(tdb.migratorUrl, (c) =>
    c.query(`update pgboss.queue set expire_seconds = 900 where name = 'media.process'`),
  )
  await runMigrations({
    migratorUrl: tdb.migratorUrl,
    runtimeRole: 'app_runtime',
    logger: createLogger({ service: 'migrate', level: 'error' }),
  })
  expect(await expiry()).toBe(2 * 3600 + 15 * 60)
})

test('two platform events with the same key are one (NULLS NOT DISTINCT, plan 11)', async () => {
  await withClient(tdb.adminUrl, async (c) => {
    const insert = `insert into outbox_events (id, type, payload, dedupe_key)
      values (gen_random_uuid(), 'system.backup_failed', '{}', 'prova-dedupe')
      on conflict (organization_id, dedupe_key) where dedupe_key is not null do nothing`
    await c.query(insert)
    await c.query(insert)
    const { rows } = await c.query<{ n: number }>(
      `select count(*)::int as n from outbox_events where dedupe_key = 'prova-dedupe'`,
    )
    expect(rows[0]?.n).toBe(1)
    await c.query(`delete from outbox_events where dedupe_key = 'prova-dedupe'`)
  })
})

test("the runtime role reads the backup's tables and only asks for a backup (plan 11)", async () => {
  await withClient(tdb.runtimeUrl, async (c) => {
    await c.query('select count(*) from backup_runs')
    await c.query('select count(*) from restore_checks')
    // the migration wrote when the backup arrived
    const installed = await c.query('select installed_at from backup_installation')
    expect(installed.rowCount).toBe(1)
    await c.query(
      `insert into backup_requests (id, requested_at) values ('018f0000-0000-7000-8000-00000000b001', now())`,
    )
  })
  const denied = [
    `insert into backup_runs (id, kind, started_at, status) values ('018f0000-0000-7000-8000-00000000b002', 'requested', now(), 'running')`,
    `delete from backup_runs`,
    `insert into restore_checks (id, checked_at, status, dump_name) values ('018f0000-0000-7000-8000-00000000b003', now(), 'ok', 'x')`,
    `update backup_requests set taken_at = now()`,
    `delete from backup_requests`,
    `update backup_installation set installed_at = now()`,
  ]
  for (const query of denied)
    await expect(withClient(tdb.runtimeUrl, (c) => c.query(query))).rejects.toThrow(
      /permission denied/,
    )
})
