import { afterAll, beforeAll, expect, test } from 'vitest'
import { loginDelayMs } from '@app/domain'
import { fixedClock, startTestDatabase, withScope } from '../testing/index.js'
import type { TestDatabase } from '../testing/index.js'
import { createDb } from './client.js'
import type { DbHandle } from './client.js'
import { createPgRateLimiter } from './rate-limiter.js'

let tdb: TestDatabase
let a: DbHandle
let b: DbHandle
const clock = fixedClock(new Date('2026-10-18T10:00:00Z'))
const limiterOn = (h: DbHandle) => createPgRateLimiter({ db: h.db, clock })
const DAY = 86_400_000

beforeAll(async () => {
  tdb = await startTestDatabase()
  // two pools stand for two processes (web and worker)
  a = createDb(tdb.runtimeUrl, { max: 1, applicationName: 'limiter-a' })
  b = createDb(tdb.runtimeUrl, { max: 1, applicationName: 'limiter-b' })
})
afterAll(async () => {
  await a.close()
  await b.close()
  await tdb.stop()
})

const rawKeys = (prefix: string) =>
  withScope(tdb.runtimeUrl, { kind: 'none' }, async (c) => {
    const { rows } = await c.query<{ key: string }>(
      `select key from rate_limit_counters where key like $1 order by key`,
      [`%${prefix}%`],
    )
    return rows.map((r) => r.key)
  })

test('rate limit is shared across connections and stays out of Better Auth table', async () => {
  const la = limiterOn(a)
  const lb = limiterOn(b)
  for (let i = 0; i < 5; i++) {
    expect((await la.hit('ip:1', 10, 60_000)).allowed).toBe(true)
    expect((await lb.hit('ip:1', 10, 60_000)).allowed).toBe(true)
  }
  expect(await la.hit('ip:1', 10, 60_000)).toEqual({ allowed: false, retryAfterMs: 60_000 })
  expect(await rawKeys('ip:1')).toEqual(['hits:ip:1'])
  const { rows } = await withScope(tdb.runtimeUrl, { kind: 'none' }, (c) =>
    c.query('select 1 from rate_limits'),
  )
  expect(rows).toEqual([])
})

test('the window is fixed: it restarts after windowMs from its first hit', async () => {
  const limiter = limiterOn(a)
  expect((await limiter.hit('ip:2', 2, 60_000)).allowed).toBe(true)
  clock.advance(20_000)
  expect((await limiter.hit('ip:2', 2, 60_000)).allowed).toBe(true)
  clock.advance(20_000)
  // blocked hits do not move the window
  expect(await limiter.hit('ip:2', 2, 60_000)).toEqual({ allowed: false, retryAfterMs: 20_000 })
  clock.advance(20_000)
  expect(await limiter.hit('ip:2', 2, 60_000)).toEqual({ allowed: true, retryAfterMs: 0 })
})

test('concurrent hits are all counted', async () => {
  const la = limiterOn(a)
  const lb = limiterOn(b)
  await Promise.all(
    Array.from({ length: 10 }, (_, i) => (i % 2 ? la : lb).hit('ip:3', 100, 60_000)),
  )
  expect((await la.hit('ip:3', 11, 60_000)).allowed).toBe(true)
  expect((await la.hit('ip:3', 11, 60_000)).allowed).toBe(false)
})

const THROTTLE = { freeAttempts: 5, baseDelayMs: 30_000, maxDelayMs: 900_000, forgetAfterMs: DAY }
const reserve = (key: string, h: DbHandle = a) => limiterOn(h).reserveAttempt(key, THROTTLE)

test('attempts are counted before they are made, and reset clears them', async () => {
  for (let i = 0; i < 5; i++)
    expect(await reserve('login:x')).toEqual({ allowed: true, retryAfterMs: 0 })
  expect(await reserve('login:x')).toEqual({ allowed: false, retryAfterMs: 30_000 })
  const limiter = limiterOn(a)
  await limiter.hit('login:x', 5, 60_000)
  await limiter.reset('login:x')
  expect(await rawKeys('login:x')).toEqual([])
  expect((await reserve('login:x')).allowed).toBe(true)
})

test('a hit key never meets a failure key', async () => {
  const limiter = limiterOn(a)
  await reserve('login:y')
  await limiter.hit('failures:login:y', 5, 60_000)
  expect(await rawKeys('login:y')).toEqual(['failures:login:y', 'hits:failures:login:y'])
})

test('the wait in the database is loginDelayMs, failure after failure', async () => {
  for (let i = 0; i < 5; i++) await reserve('login:steps')
  for (let failures = 5; failures <= 16; failures++) {
    const wait = loginDelayMs(failures, THROTTLE)
    clock.advance(wait - 1000)
    expect(await reserve('login:steps')).toEqual({ allowed: false, retryAfterMs: 1000 })
    clock.advance(1000)
    expect((await reserve('login:steps')).allowed).toBe(true)
  }
})

test('attempts in parallel from two processes never pass together (D-38)', async () => {
  for (let i = 0; i < 4; i++) await reserve('login:race')
  // the fifth free attempt and then the wait: of 20 at once only one is let through
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => reserve('login:race', i % 2 === 0 ? a : b)),
  )
  expect(results.filter((r) => r.allowed)).toHaveLength(1)
})

test('a limit of zero blocks the first hit for the whole window', async () => {
  expect(await limiterOn(a).hit('ip:4', 0, 60_000)).toEqual({
    allowed: false,
    retryAfterMs: 60_000,
  })
})

test('reset starts a fresh window', async () => {
  const limiter = limiterOn(a)
  await limiter.hit('ip:5', 1, 60_000)
  expect((await limiter.hit('ip:5', 1, 60_000)).allowed).toBe(false)
  await limiter.reset('ip:5')
  expect(await limiter.hit('ip:5', 1, 60_000)).toEqual({ allowed: true, retryAfterMs: 0 })
})

test('peek tells whether a hit would pass, without counting', async () => {
  const limiter = limiterOn(a)
  expect(await limiter.peek('peek:1', 2, 60_000)).toEqual({ allowed: true, retryAfterMs: 0 })
  await limiter.hit('peek:1', 2, 60_000)
  expect((await limiter.peek('peek:1', 2, 60_000)).allowed).toBe(true)
  expect((await limiter.peek('peek:1', 2, 60_000)).allowed).toBe(true)
  await limiter.hit('peek:1', 2, 60_000)
  expect(await limiter.peek('peek:1', 2, 60_000)).toEqual({ allowed: false, retryAfterMs: 60_000 })
  clock.advance(60_000)
  expect((await limiter.peek('peek:1', 2, 60_000)).allowed).toBe(true)
})

test('failures older than the memory are forgotten, and a new one starts again from one', async () => {
  for (let i = 0; i < 5; i++) await reserve('login:old')
  expect((await reserve('login:old')).allowed).toBe(false)
  clock.advance(DAY)
  expect((await reserve('login:old')).allowed).toBe(true)
  const counted = await withScope(tdb.runtimeUrl, { kind: 'none' }, (c) =>
    c.query<{ count: number }>(
      `select count from rate_limit_counters where key = 'failures:login:old'`,
    ),
  )
  expect(counted.rows[0]?.count).toBe(1)
})

test('deleteIdleBefore removes the counters nobody touched since, and only those', async () => {
  const limiter = limiterOn(a)
  await limiter.hit('ip:idle', 5, 60_000)
  await reserve('login:idle')
  clock.advance(3 * DAY)
  await limiter.hit('ip:busy', 5, 60_000)
  const cutoff = new Date(clock.now().getTime() - 2 * DAY)
  expect(await limiter.deleteIdleBefore(cutoff)).toBeGreaterThanOrEqual(2)
  expect(await rawKeys(':idle')).toEqual([])
  expect(await rawKeys('ip:busy')).toEqual(['hits:ip:busy'])
  expect(await limiter.deleteIdleBefore(cutoff)).toBe(0)
})
