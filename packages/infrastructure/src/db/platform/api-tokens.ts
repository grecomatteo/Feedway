import { and, desc, eq, gt, isNull, or, sql, type SQL } from 'drizzle-orm'
import type {
  AgentRevokeReason,
  ApiTokenFilter,
  ApiTokenRecord,
  ApiTokensRepository,
} from '@app/application'
import { AGENT_SCOPES } from '@app/domain'
import type { DbExecutor } from '../client.js'
import { apiTokens } from './schema.js'

// Personal tokens (plan 10 Task M9): every query but the lookup by hash filters by the agency, or
// by the person in their own scope, in SQL too; row level security is the second barrier.

const columns = {
  id: apiTokens.id,
  organizationId: apiTokens.organizationId,
  userId: apiTokens.userId,
  name: apiTokens.name,
  scopes: apiTokens.scopes,
  expiresAt: apiTokens.expiresAt,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
  lastIp: apiTokens.lastIp,
  revokedAt: apiTokens.revokedAt,
  revokedReason: apiTokens.revokedReason,
}

type Row = Omit<ApiTokenRecord, 'scopes' | 'revokedReason'> & {
  scopes: string[]
  revokedReason: string | null
}

const toRecord = (r: Row): ApiTokenRecord => ({
  ...r,
  // the check constraint keeps them valid; the order is the levels'
  scopes: AGENT_SCOPES.filter((s) => r.scopes.includes(s)),
  revokedReason: r.revokedReason as AgentRevokeReason | null,
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const named = (filter: ApiTokenFilter & { id?: string }): SQL[] => [
  ...(filter.organizationId === undefined
    ? []
    : [eq(apiTokens.organizationId, filter.organizationId)]),
  ...(filter.userId === undefined ? [] : [eq(apiTokens.userId, filter.userId)]),
  ...(filter.id === undefined ? [] : [eq(apiTokens.id, filter.id)]),
]

export function drizzleApiTokens(db: DbExecutor): ApiTokensRepository {
  return {
    async findByHash(tokenHash) {
      const [row] = await db
        .select(columns)
        .from(apiTokens)
        .where(eq(apiTokens.tokenHash, tokenHash))
      return row ? toRecord(row) : null
    },
    async findById(organizationId, id) {
      if (!UUID.test(id)) return null
      const [row] = await db
        .select(columns)
        .from(apiTokens)
        .where(and(eq(apiTokens.organizationId, organizationId), eq(apiTokens.id, id)))
      return row ? toRecord(row) : null
    },
    async create(token) {
      await db.insert(apiTokens).values(token)
    },
    async listActive(filter, now) {
      const rows = await db
        .select(columns)
        .from(apiTokens)
        .where(
          and(
            ...named(filter),
            isNull(apiTokens.revokedAt),
            ...(now === null
              ? []
              : [or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now))]),
          ),
        )
        .orderBy(desc(apiTokens.createdAt), desc(apiTokens.id))
      return rows.map(toRecord)
    },
    async touch(organizationId, id, use) {
      await db
        .update(apiTokens)
        // `updated_at` stays: it tells when the token last changed, not when it was used
        .set({ lastUsedAt: use.at, lastIp: use.ip, updatedAt: sql`${apiTokens.updatedAt}` })
        .where(
          and(
            eq(apiTokens.organizationId, organizationId),
            eq(apiTokens.id, id),
            isNull(apiTokens.revokedAt),
          ),
        )
    },
    async revokeAll(filter, end) {
      if (filter.id !== undefined && !UUID.test(filter.id)) return []
      const rows = await db
        .update(apiTokens)
        .set({ revokedAt: end.at, revokedBy: end.by, revokedReason: end.reason, updatedAt: end.at })
        .where(and(...named(filter), isNull(apiTokens.revokedAt)))
        .returning(columns)
      return rows.map(toRecord)
    },
  }
}
