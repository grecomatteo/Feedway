import { unusedMediaTools } from '../tests/media-tools.js'
import { UNUSED_TELEGRAM } from '../tests/telegram-unused.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { JobQueue, QueueName } from '@app/application'
import { createAvatarProcessor, createLogger, createPgBossQueue } from '@app/infrastructure'
import { startTestDatabase } from '@app/infrastructure/testing'
import type { TestDatabase } from '@app/infrastructure/testing'
import { startWorker } from './start-worker.js'
import type { WorkerDeps } from './start-worker.js'
import { NO_PUBLISHING } from '../tests/no-publishing.js'

// Handlers under test here never open a transaction.
const services: WorkerDeps['services'] = {
  uow: {
    run: () => Promise.reject(new Error('not used in this test')),
    runAsSystem: () => Promise.reject(new Error('not used in this test')),
  },
  clock: { now: () => new Date('2026-10-18T10:00:00Z') },
  ids: { newId: () => '00000000-0000-7000-8000-000000000000' },
  storage: {
    put: () => Promise.reject(new Error('not used in this test')),
    get: () => Promise.reject(new Error('not used in this test')),
    getRange: () => Promise.reject(new Error('not used in this test')),
    delete: () => Promise.reject(new Error('not used in this test')),
    deletePrefix: () => Promise.reject(new Error('not used in this test')),
    list: () => Promise.reject(new Error('not used in this test')),
  },
  uploadParts: {
    receive: () => Promise.reject(new Error('not used in this test')),
    keep: () => Promise.reject(new Error('not used in this test')),
    discard: () => Promise.reject(new Error('not used in this test')),
    head: () => Promise.reject(new Error('not used in this test')),
    assemble: () => {
      throw new Error('not used in this test')
    },
    remove: () => Promise.reject(new Error('not used in this test')),
    list: () => Promise.reject(new Error('not used in this test')),
  },
  credentials: { deleteAllCredentials: () => Promise.reject(new Error('not used in this test')) },
  rateLimiter: { deleteIdleBefore: () => Promise.reject(new Error('not used in this test')) },
  zip: {
    create: () => {
      throw new Error('not used in this test')
    },
  },
  mailer: {
    isConfigured: () => Promise.reject(new Error('not used in this test')),
    send: () => Promise.reject(new Error('not used in this test')),
  },
  signedTokens: {
    sign: () => {
      throw new Error('not used in this test')
    },
    verify: () => {
      throw new Error('not used in this test')
    },
    deviceHash: () => {
      throw new Error('not used in this test')
    },
    olderDeviceHashes: () => {
      throw new Error('not used in this test')
    },
    addressHash: () => {
      throw new Error('not used in this test')
    },
  },
  translate: () => {
    throw new Error('not used in this test')
  },
  panel: {
    url: new URL('https://pannello.example.test'),
    productName: 'Feedway',
    defaultTimezone: 'Europe/Rome',
  },
  // the account jobs are not these tests'
  connectors: {},
  publishing: NO_PUBLISHING,
  insightsReaders: {},
  connectionTokens: {
    seal: () => Promise.reject(new Error('not used')),
    open: () => Promise.reject(new Error('not used')),
  },
  telegram: UNUSED_TELEGRAM,
  metaReminders: {
    integrations: { get: () => Promise.reject(new Error('not used')) },
    graph: { version: 'v24.0', sunset: '2099-12-31' },
  },
  images: createAvatarProcessor(),
  media: unusedMediaTools,
}

const logger = createLogger({ service: 'worker', level: 'error' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitFor(check: () => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await sleep(100)
  }
}

let tdb: TestDatabase
let producer: JobQueue

beforeAll(async () => {
  tdb = await startTestDatabase()
  producer = await createPgBossQueue({ url: tdb.runtimeUrl, logger, role: 'producer' })
  // short expiry so a job lost to a crash is retried within the test
  const admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  await admin.query(`update pgboss.queue set expire_seconds = 5 where name = 'system.selftest'`)
  await admin.end()
}, 120_000)

afterAll(async () => {
  await producer.stop({ graceful: false, timeoutMs: 1000 })
  await tdb.stop()
})

async function worker(onSelftest: (job: { id: string }) => Promise<void>) {
  const queue = await createPgBossQueue({ url: tdb.runtimeUrl, logger, role: 'consumer' })
  const started = await startWorker({
    queue,
    logger,
    services,
    heartbeatPath: join(mkdtempSync(join(tmpdir(), 'w-')), 'heartbeat'),
    heartbeatEveryMs: 1000,
    queues: ['system.selftest' satisfies QueueName],
    handlers: { 'system.selftest': onSelftest },
  })
  // simulates a crash: no waiting for running handlers
  const kill = () => queue.stop({ graceful: false, timeoutMs: 0 })
  return { ...started, kill }
}

test('stop waits for the running job to finish', async () => {
  let started = false
  let finished = false
  const w = await worker(async () => {
    started = true
    await sleep(1500)
    finished = true
  })
  await producer.send('system.selftest', { requestedAt: 't' })
  await waitFor(() => started, 20_000)
  await w.stop()
  expect(finished).toBe(true)
}, 60_000)

// prova 0.21.5: «Database not opened» at the restart of the worker in the middle of a sending
test('a publishing step longer than the stop is interrupted while the queue still takes its next one', async () => {
  let queued: string | null | Error = null
  const started = new Set<string>()
  const interrupted: string[] = []
  const untilAborted = (name: string, signal: AbortSignal | undefined) =>
    new Promise<void>((resolve) => {
      started.add(name)
      signal?.addEventListener('abort', () => {
        interrupted.push(name)
        resolve()
      })
    })
  const queue = await createPgBossQueue({ url: tdb.runtimeUrl, logger, role: 'consumer' })
  const w = await startWorker({
    queue,
    logger,
    services,
    heartbeatPath: join(mkdtempSync(join(tmpdir(), 'w-')), 'heartbeat'),
    heartbeatEveryMs: 1000,
    queues: ['target.prepare', 'system.selftest'],
    handlers: {
      'target.prepare': async (job, d) => {
        await untilAborted('target.prepare', job.signal)
        // its outcome written on the database first
        await sleep(100)
        queued = await d.queue
          .send('notify.dispatch', {})
          .catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))))
      },
      // any other job is only interrupted at the end, as failed: the next worker runs it again
      'system.selftest': async (job) => {
        await untilAborted('system.selftest', job.signal)
      },
    },
    stopTimes: { interruptAfterMs: 300, timeoutMs: 3000 },
  })
  await producer.send('system.selftest', { requestedAt: 't' })
  await producer.send('target.prepare', { organizationId: 'o', targetId: 't', generation: 1 })
  await waitFor(() => started.size === 2, 20_000)
  await w.stop()
  expect(queued).toEqual(expect.any(String))
  expect(interrupted).toEqual(['target.prepare', 'system.selftest'])
  const admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  const { rows } = await admin.query<{ name: string; state: string }>(
    `select name, state from pgboss.job where name in ('target.prepare', 'system.selftest')
      and state <> 'completed'`,
  )
  await admin.query(`delete from pgboss.job where state <> 'completed'`)
  await admin.end()
  expect(rows).toEqual([{ name: 'system.selftest', state: 'retry' }])
}, 60_000)

test('job interrupted by a hard stop is picked up again', async () => {
  const done: string[] = []
  let started = false
  const a = await worker(() => {
    started = true
    return new Promise<void>(() => undefined) // never finishes
  })
  const id = await producer.send('system.selftest', { requestedAt: 't' })
  await waitFor(() => started, 20_000)
  await a.kill()
  const b = await worker((job) => {
    done.push(job.id)
    return Promise.resolve()
  })
  await waitFor(() => id !== null && done.includes(id), 90_000)
  await b.stop()
}, 120_000)
