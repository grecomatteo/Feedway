import { eq, inArray, lt, sql } from 'drizzle-orm'
import type { Clock, RateLimiter } from '@app/application'
import { loginDelayMs } from '@app/domain'
import type { DbExecutor } from './client.js'
import { rateLimitCounters } from './platform/schema.js'

const hitKey = (key: string) => `hits:${key}`
const failureKey = (key: string) => `failures:${key}`

/**
 * Counters on our own table, so every web and worker process shares them. For hits
 * `started_at` is the start of the current fixed window; for failures `updated_at` is the time
 * of the last one. Times come from the injected clock: all processes run on one host.
 */
export function createPgRateLimiter(deps: { db: DbExecutor; clock: Clock }): RateLimiter {
  const { db, clock } = deps
  const t = rateLimitCounters
  return {
    async hit(key, limit, windowMs) {
      const now = clock.now()
      const expired = sql`${t.startedAt} <= ${new Date(now.getTime() - windowMs)}`
      const [row] = await db
        .insert(t)
        .values({ key: hitKey(key), count: 1, startedAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: t.key,
          set: {
            count: sql`case when ${expired} then 1 else ${t.count} + 1 end`,
            startedAt: sql`case when ${expired} then ${now} else ${t.startedAt} end`,
            updatedAt: now,
          },
        })
        .returning({ count: t.count, startedAt: t.startedAt })
      if (!row) throw new Error('rate limit upsert returned no row')
      if (row.count <= limit) return { allowed: true, retryAfterMs: 0 }
      const left = row.startedAt.getTime() + windowMs - now.getTime()
      return { allowed: false, retryAfterMs: Math.min(windowMs, Math.max(0, left)) }
    },
    async peek(key, limit, windowMs) {
      const now = clock.now()
      const [row] = await db
        .select({ count: t.count, startedAt: t.startedAt })
        .from(t)
        .where(eq(t.key, hitKey(key)))
      const left = row ? row.startedAt.getTime() + windowMs - now.getTime() : 0
      if (!row || left <= 0 || row.count < limit) return { allowed: true, retryAfterMs: 0 }
      return { allowed: false, retryAfterMs: Math.min(windowMs, left) }
    },
    async reserveAttempt(key, throttle) {
      const now = clock.now()
      const { freeAttempts, baseDelayMs, maxDelayMs, forgetAfterMs } = throttle
      const forgotten = sql`${t.updatedAt} <= ${new Date(now.getTime() - forgetAfterMs)}`
      // loginDelayMs in SQL: the wait after `count` failures, from the last one
      const waited = sql`${t.updatedAt} <= ${now}::timestamptz - least(
        ${baseDelayMs}::float8 * power(2, least(${t.count} - ${freeAttempts}, 10)),
        ${maxDelayMs}::float8
      ) * interval '1 millisecond'`
      const [row] = await db
        .insert(t)
        .values({ key: failureKey(key), count: 1, startedAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: t.key,
          set: {
            count: sql`case when ${forgotten} then 1 else ${t.count} + 1 end`,
            startedAt: sql`case when ${forgotten} then ${now} else ${t.startedAt} end`,
            updatedAt: now,
          },
          setWhere: sql`${forgotten} or ${t.count} < ${freeAttempts} or ${waited}`,
        })
        .returning({ count: t.count })
      if (row) return { allowed: true, retryAfterMs: 0 }
      const [held] = await db
        .select({ count: t.count, lastAt: t.updatedAt })
        .from(t)
        .where(eq(t.key, failureKey(key)))
      // gone meanwhile (a success): the next attempt finds the way open
      if (!held) return { allowed: false, retryAfterMs: 1000 }
      const left = loginDelayMs(held.count, throttle) - (now.getTime() - held.lastAt.getTime())
      return { allowed: false, retryAfterMs: Math.max(1000, left) }
    },
    async reset(key) {
      await db.delete(t).where(inArray(t.key, [hitKey(key), failureKey(key)]))
    },
    async deleteIdleBefore(before) {
      const result = await db.delete(t).where(lt(t.updatedAt, before))
      return result.rowCount ?? 0
    },
  }
}
