import type { AuditAction, AuditLog, AuditSource, IdGenerator } from '@app/application'
import { isPersonalAuditAction } from '@app/application'
import { and, count, desc, eq, gte, inArray, isNull, lt, lte, sql, type SQL } from 'drizzle-orm'
import type { DbExecutor } from '../client.js'
import type { TxContext } from '../tx-context.js'
import { auditLog } from './schema.js'

const positionOf = sql<string>`to_char(${auditLog.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

function olderThan(after: { position: string; id: string }): SQL[] {
  const at = sql`${after.position}::timestamptz`
  // the plain bound lets the index range-scan
  return [
    lte(auditLog.createdAt, at),
    sql`(${auditLog.createdAt}, ${auditLog.id}) < (${at}, ${after.id}::uuid)`,
  ]
}

// user.* actions may be personal too (user.anonymized has one entry per agency and one personal)
const isAgencyAction = (action: string) =>
  action.startsWith('workspace.') ||
  action.startsWith('member.') ||
  action.startsWith('organization.') ||
  action.startsWith('agent.')

export function drizzleAuditLog(db: DbExecutor, ids: IdGenerator, ctx: TxContext): AuditLog {
  return {
    async record(entry) {
      if (isPersonalAuditAction(entry.action) && entry.organizationId !== null) {
        // a personal entry inside an agency would show the person's account events to it
        throw new Error(`audit action ${entry.action} is personal: organizationId must be null`)
      }
      if (isAgencyAction(entry.action) && entry.organizationId === null && ctx.kind !== 'system') {
        // an agency event without its agency would vanish from that agency's log; platform
        // entries (no agency) are written in the system scope
        throw new Error(
          `audit action ${entry.action} needs an organizationId outside the system scope`,
        )
      }
      await db.insert(auditLog).values({
        id: ids.newId(),
        organizationId: entry.organizationId,
        actorId: entry.actorId,
        source: entry.source,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        workspaceId: entry.workspaceId,
        ip: entry.ip,
        // an agent's action says which agent did it («Matteo, con Claude»)
        data:
          entry.agent === undefined
            ? (entry.data ?? {})
            : { ...entry.data, via: entry.agent.via, connectionId: entry.agent.connectionId },
      })
    },
    async countByAgents(q) {
      if (q.actions.length === 0) return 0
      const [row] = await db
        .select({ n: count() })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.organizationId, q.organizationId),
            // an agent's call, or a personal token's on the REST API (plan 10 Task M9)
            inArray(auditLog.source, ['mcp', 'api']),
            inArray(auditLog.action, [...q.actions]),
            gte(auditLog.createdAt, q.from),
            lt(auditLog.createdAt, q.to),
          ),
        )
      return row?.n ?? 0
    },
    async exists(q) {
      const [row] = await db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(
          and(
            q.organizationId === null
              ? isNull(auditLog.organizationId)
              : eq(auditLog.organizationId, q.organizationId),
            eq(auditLog.action, q.action),
            eq(auditLog.entityId, q.entityId),
            q.source === undefined ? undefined : eq(auditLog.source, q.source),
          ),
        )
        .limit(1)
      return row !== undefined
    },
    async latest(q) {
      const [row] = await db
        .select({ createdAt: auditLog.createdAt, data: auditLog.data })
        .from(auditLog)
        .where(
          and(
            q.organizationId === null
              ? isNull(auditLog.organizationId)
              : eq(auditLog.organizationId, q.organizationId),
            eq(auditLog.action, q.action),
            eq(auditLog.entityId, q.entityId),
          ),
        )
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(1)
      return row ? { createdAt: row.createdAt, data: row.data as Record<string, unknown> } : null
    },
    async shortenIpsBefore(before) {
      const { rows } = await db.execute<{ n: number }>(
        sql`select audit_shorten_ips(${before}::timestamptz) as n`,
      )
      return rows[0]?.n ?? 0
    },
    async purgeBefore(q) {
      if (q.platformOnly && ctx.kind !== 'system')
        throw new Error("the platform's entries are purged only in the system scope")
      if (!q.platformOnly && ctx.kind !== 'organization')
        throw new Error("an agency's entries are purged only in its scope")
      // the log is append-only for the runtime role: this function is its only delete, and row
      // level security still applies inside it
      const { rows } = await db.execute<{ n: number }>(
        sql`select audit_purge(${q.before}::timestamptz, array[${sql.join(
          q.keep.map((a) => sql`${a}`),
          sql`, `,
        )}]::text[], ${q.platformOnly}, ${q.limit}::integer) as n`,
      )
      return rows[0]?.n ?? 0
    },
    async listForOrganization(q) {
      // the agency filter is explicit: row level security also lets a person read their own
      // personal entries (organization_id null), which never belong in an agency's log
      const where: SQL[] = [eq(auditLog.organizationId, q.organizationId)]
      if (q.workspaceId !== undefined) where.push(eq(auditLog.workspaceId, q.workspaceId))
      if (q.actorId !== undefined) where.push(eq(auditLog.actorId, q.actorId))
      if (q.action !== undefined) where.push(eq(auditLog.action, q.action))
      if (q.source !== undefined) where.push(eq(auditLog.source, q.source))
      if (q.entity !== undefined) where.push(eq(auditLog.entity, q.entity))
      if (q.entityId !== undefined) where.push(eq(auditLog.entityId, q.entityId))
      if (q.from !== undefined) where.push(gte(auditLog.createdAt, q.from))
      if (q.to !== undefined) where.push(lt(auditLog.createdAt, q.to))
      if (q.after !== undefined) where.push(...olderThan(q.after))
      const rows = await db
        .select({
          id: auditLog.id,
          organizationId: auditLog.organizationId,
          actorId: auditLog.actorId,
          source: auditLog.source,
          action: auditLog.action,
          entity: auditLog.entity,
          entityId: auditLog.entityId,
          workspaceId: auditLog.workspaceId,
          data: auditLog.data,
          createdAt: auditLog.createdAt,
          position: positionOf,
        })
        .from(auditLog)
        .where(and(...where))
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(q.limit)
      return rows.map((row) => ({
        ...row,
        organizationId: q.organizationId,
        source: row.source as AuditSource,
        action: row.action as AuditAction,
        data: row.data as Record<string, unknown>,
      }))
    },
    async listOwn(q) {
      // explicit filters on top of row level security: one agency (or none) and one actor
      const where: SQL[] = [
        q.organizationId === null
          ? isNull(auditLog.organizationId)
          : eq(auditLog.organizationId, q.organizationId),
        eq(auditLog.actorId, q.actorId),
      ]
      if (q.after !== undefined) where.push(...olderThan(q.after))
      const rows = await db
        .select({
          id: auditLog.id,
          organizationId: auditLog.organizationId,
          source: auditLog.source,
          action: auditLog.action,
          entity: auditLog.entity,
          entityId: auditLog.entityId,
          workspaceId: auditLog.workspaceId,
          ip: sql<string | null>`host(${auditLog.ip})`,
          data: auditLog.data,
          createdAt: auditLog.createdAt,
          position: positionOf,
        })
        .from(auditLog)
        .where(and(...where))
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(q.limit)
      return rows.map((row) => ({
        ...row,
        actorId: q.actorId,
        source: row.source as AuditSource,
        action: row.action as AuditAction,
        data: row.data as Record<string, unknown>,
      }))
    },
  }
}
