import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm'
import type {
  AgentConnectionFilter,
  AgentConnectionRecord,
  AgentConnectionsRepository,
  AgentRevokeReason,
} from '@app/application'
import { AGENT_SCOPES, type AgentScope } from '@app/domain'
import type { DbExecutor } from '../client.js'
import { agentConnections } from './schema.js'

// The agents connected to an agency (plan 10 Task M2): every query filters by the agency, or by
// the person in their own scope, in SQL too; row level security is the second barrier.

const columns = {
  id: agentConnections.id,
  organizationId: agentConnections.organizationId,
  userId: agentConnections.userId,
  clientId: agentConnections.clientId,
  clientName: agentConnections.clientName,
  clientHost: agentConnections.clientHost,
  scopes: agentConnections.scopes,
  createdAt: agentConnections.createdAt,
  updatedAt: agentConnections.updatedAt,
  lastUsedAt: agentConnections.lastUsedAt,
  lastIp: agentConnections.lastIp,
  revokedAt: agentConnections.revokedAt,
  revokedReason: agentConnections.revokedReason,
}

type Row = Omit<AgentConnectionRecord, 'scopes' | 'revokedReason'> & {
  scopes: string[]
  revokedReason: string | null
}

const toRecord = (r: Row): AgentConnectionRecord => ({
  ...r,
  // the check constraint keeps them valid; the order is the levels'
  scopes: AGENT_SCOPES.filter((s: AgentScope) => r.scopes.includes(s)),
  revokedReason: r.revokedReason as AgentRevokeReason | null,
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function drizzleAgentConnections(db: DbExecutor): AgentConnectionsRepository {
  const active = (organizationId: string, ...more: SQL[]) =>
    and(
      eq(agentConnections.organizationId, organizationId),
      isNull(agentConnections.revokedAt),
      ...more,
    )
  const named = (filter: AgentConnectionFilter) =>
    and(
      isNull(agentConnections.revokedAt),
      ...(filter.organizationId === undefined
        ? []
        : [eq(agentConnections.organizationId, filter.organizationId)]),
      ...(filter.userId === undefined ? [] : [eq(agentConnections.userId, filter.userId)]),
      ...(filter.clientId === undefined ? [] : [eq(agentConnections.clientId, filter.clientId)]),
    )
  return {
    async findActive(organizationId, userId, clientId) {
      const [row] = await db
        .select(columns)
        .from(agentConnections)
        .where(
          active(
            organizationId,
            eq(agentConnections.userId, userId),
            eq(agentConnections.clientId, clientId),
          ),
        )
      return row ? toRecord(row) : null
    },
    async touch(organizationId, id, use) {
      await db
        .update(agentConnections)
        // `updated_at` stays: it tells when the consent last changed, not when it was used
        .set({ lastUsedAt: use.at, lastIp: use.ip, updatedAt: sql`${agentConnections.updatedAt}` })
        .where(active(organizationId, eq(agentConnections.id, id)))
    },
    async findActiveForUpdate(organizationId, userId, clientId) {
      const [row] = await db
        .select(columns)
        .from(agentConnections)
        .where(
          active(
            organizationId,
            eq(agentConnections.userId, userId),
            eq(agentConnections.clientId, clientId),
          ),
        )
        .for('update')
      return row ? toRecord(row) : null
    },
    async findById(organizationId, id) {
      if (!UUID.test(id)) return null
      const [row] = await db
        .select(columns)
        .from(agentConnections)
        .where(
          and(eq(agentConnections.organizationId, organizationId), eq(agentConnections.id, id)),
        )
      return row ? toRecord(row) : null
    },
    async create(connection) {
      await db.insert(agentConnections).values(connection)
    },
    async update(organizationId, id, change) {
      await db
        .update(agentConnections)
        .set(change)
        .where(
          and(eq(agentConnections.organizationId, organizationId), eq(agentConnections.id, id)),
        )
    },
    async listActive(filter) {
      const rows = await db
        .select(columns)
        .from(agentConnections)
        .where(named(filter))
        .orderBy(desc(agentConnections.createdAt), desc(agentConnections.id))
      return rows.map(toRecord)
    },
    async revoke(organizationId, id, end) {
      if (!UUID.test(id)) return false
      const rows = await db
        .update(agentConnections)
        .set({ revokedAt: end.at, revokedBy: end.by, revokedReason: end.reason })
        .where(active(organizationId, eq(agentConnections.id, id)))
        .returning({ id: agentConnections.id })
      return rows.length > 0
    },
    async revokeAll(filter, end) {
      const rows = await db
        .update(agentConnections)
        .set({ revokedAt: end.at, revokedBy: end.by, revokedReason: end.reason })
        .where(named(filter))
        .returning(columns)
      return rows.map(toRecord)
    },
  }
}
