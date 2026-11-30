import { and, eq, lte } from 'drizzle-orm'
import type { IdempotencyKeyRef, IdempotencyKeysRepository } from '@app/application'
import type { DbExecutor } from '../client.js'
import { idempotencyKeys } from './schema.js'

// The answers of an agent's write calls (plan 10 Task M3, spec agenti e MCP §8.5). Every query
// names the agency in SQL too; row level security is the second barrier.

const ofRef = (ref: IdempotencyKeyRef) =>
  and(
    eq(idempotencyKeys.organizationId, ref.organizationId),
    eq(idempotencyKeys.connectionId, ref.connectionId),
    eq(idempotencyKeys.key, ref.key),
  )

/** Still the running claim taken at `claimedAt`, not one a later call took after it expired. */
const ownClaim = (claimedAt: Date) =>
  and(eq(idempotencyKeys.status, 'running'), eq(idempotencyKeys.createdAt, claimedAt))

export function drizzleIdempotencyKeys(db: DbExecutor): IdempotencyKeysRepository {
  return {
    async claim(ref, call) {
      // an expired row is no row: free the key first, then take it if nobody holds it
      await db
        .delete(idempotencyKeys)
        .where(and(ofRef(ref), lte(idempotencyKeys.expiresAt, call.now)))
      const taken = await db
        .insert(idempotencyKeys)
        .values({
          ...ref,
          tool: call.tool,
          inputHash: call.inputHash,
          status: 'running',
          createdAt: call.now,
          expiresAt: call.expiresAt,
        })
        .onConflictDoNothing()
        .returning({ key: idempotencyKeys.key })
      if (taken.length > 0) return { state: 'claimed' }
      const [held] = await db
        .select({
          tool: idempotencyKeys.tool,
          inputHash: idempotencyKeys.inputHash,
          status: idempotencyKeys.status,
          response: idempotencyKeys.response,
        })
        .from(idempotencyKeys)
        .where(ofRef(ref))
      // gone between the insert and the read: only another call's release does that
      if (!held) return { state: 'running', tool: call.tool, inputHash: call.inputHash }
      return held.status === 'done'
        ? { state: 'done', tool: held.tool, inputHash: held.inputHash, response: held.response }
        : { state: 'running', tool: held.tool, inputHash: held.inputHash }
    },
    async complete(ref, claimedAt, response, expiresAt) {
      await db
        .update(idempotencyKeys)
        .set({ status: 'done', response, expiresAt })
        .where(and(ofRef(ref), ownClaim(claimedAt)))
    },
    async release(ref, claimedAt) {
      await db.delete(idempotencyKeys).where(and(ofRef(ref), ownClaim(claimedAt)))
    },
    async deleteExpired(before) {
      const rows = await db
        .delete(idempotencyKeys)
        .where(lte(idempotencyKeys.expiresAt, before))
        .returning({ key: idempotencyKeys.key })
      return rows.length
    },
  }
}
