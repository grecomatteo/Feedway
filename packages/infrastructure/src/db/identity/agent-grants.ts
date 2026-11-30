import { and, eq, isNull, sql, type SQL } from 'drizzle-orm'
import type { AgentGrantsRepository } from '@app/application'
import type { DbExecutor } from '../client.js'
import { oauthAccessTokens, oauthConsents, oauthRefreshTokens, verifications } from './schema.js'

// The grants of the agents' authorization server (plan 10 Task M2, ADR 026): the plugin's
// tables, outside row level security like the sessions; revoked in the caller's transaction.

/** The authorization server's grants, in the caller's transaction. */
export function drizzleAgentGrants(db: DbExecutor): AgentGrantsRepository {
  return {
    async revoke(filter) {
      const now = new Date()
      const of = (
        table: typeof oauthConsents | typeof oauthRefreshTokens | typeof oauthAccessTokens,
      ): SQL[] => [
        ...(filter.userId === undefined ? [] : [eq(table.userId, filter.userId)]),
        ...(filter.organizationId === undefined
          ? []
          : [eq(table.referenceId, filter.organizationId)]),
        ...(filter.clientId === undefined ? [] : [eq(table.clientId, filter.clientId)]),
      ]
      await db.delete(oauthConsents).where(and(...of(oauthConsents)))
      const refresh = await db
        .update(oauthRefreshTokens)
        .set({ revoked: now })
        .where(and(...of(oauthRefreshTokens), isNull(oauthRefreshTokens.revoked)))
        .returning({ id: oauthRefreshTokens.id })
      const access = await db
        .update(oauthAccessTokens)
        .set({ revoked: now })
        .where(and(...of(oauthAccessTokens), isNull(oauthAccessTokens.revoked)))
        .returning({ id: oauthAccessTokens.id })
      // the codes given and not yet exchanged (ten minutes at most): kept by the library as
      // verification values, the person and the agency inside their JSON
      const code = sql`${verifications.value} like '{"type":"authorization_code"%'`
      await db
        .delete(verifications)
        .where(
          and(
            code,
            ...(filter.userId === undefined
              ? []
              : [sql`(${verifications.value}::jsonb ->> 'userId') = ${filter.userId}`]),
            ...(filter.organizationId === undefined
              ? []
              : [
                  sql`(${verifications.value}::jsonb ->> 'referenceId') = ${filter.organizationId}`,
                ]),
            ...(filter.clientId === undefined
              ? []
              : [
                  sql`(${verifications.value}::jsonb -> 'query' ->> 'client_id') = ${filter.clientId}`,
                ]),
          ),
        )
      return refresh.length + access.length
    },
  }
}
