import { and, desc, eq, isNull, lte, notInArray, or } from 'drizzle-orm'
import type { AgentPreviewKind, AgentPreviewsRepository } from '@app/application'
import type { DbExecutor } from '../client.js'
import { agentPreviews } from './schema.js'

// The previews of an agent's actions in bulk (plan 10 Tasks M7 and M8). Every query names the
// agency in SQL too; row level security is the second barrier.

export function drizzleAgentPreviews(db: DbExecutor): AgentPreviewsRepository {
  return {
    async insert(record) {
      await db.insert(agentPreviews).values({ ...record, usedAt: null })
    },
    async findForUpdate(organizationId, id) {
      const [row] = await db
        .select()
        .from(agentPreviews)
        .where(and(eq(agentPreviews.organizationId, organizationId), eq(agentPreviews.id, id)))
        .for('update')
      if (!row) return null
      return {
        ...row,
        kind: row.kind as AgentPreviewKind,
        rows: Array.isArray(row.rows) ? (row.rows as unknown[]) : [],
      }
    },
    async markUsed(organizationId, id, at) {
      const rows = await db
        .update(agentPreviews)
        .set({ usedAt: at })
        .where(
          and(
            eq(agentPreviews.organizationId, organizationId),
            eq(agentPreviews.id, id),
            isNull(agentPreviews.usedAt),
          ),
        )
        .returning({ id: agentPreviews.id })
      return rows.length > 0
    },
    async pruneForConnection(organizationId, connectionId, keep, now) {
      const ofConnection = and(
        eq(agentPreviews.organizationId, organizationId),
        eq(agentPreviews.connectionId, connectionId),
      )
      const newest = (
        await db
          .select({ id: agentPreviews.id })
          .from(agentPreviews)
          .where(ofConnection)
          .orderBy(desc(agentPreviews.createdAt), desc(agentPreviews.id))
          .limit(keep)
      ).map((r) => r.id)
      await db
        .delete(agentPreviews)
        .where(
          and(
            ofConnection,
            newest.length === 0
              ? undefined
              : or(lte(agentPreviews.expiresAt, now), notInArray(agentPreviews.id, newest)),
          ),
        )
    },
    async deleteExpired(before) {
      const rows = await db
        .delete(agentPreviews)
        .where(lte(agentPreviews.expiresAt, before))
        .returning({ id: agentPreviews.id })
      return rows.length
    },
  }
}
