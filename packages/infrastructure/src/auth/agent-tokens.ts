import { createHash } from 'node:crypto'
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm'
import type { AgentTokenVerifier, Clock } from '@app/application'
import type { Db } from '../db/client.js'
import { oauthAccessTokens, oauthClients, sessions } from '../db/identity/schema.js'

/**
 * Reads an agent's access token back for the MCP server (plan 10 Task M3, ADR 027), from the
 * tables of the authorization server, with the rules of its own introspection
 * (`validateOpaqueAccessToken` of `@better-auth/oauth-provider` 1.7.28): found by its hash,
 * not expired, not revoked, of a client not disabled, its session (when it has one) still
 * open. On top, the token must be for this server (`resource`) and name a person and an agency.
 * `agents.int.test.ts` checks, on the real plugin, that the two answers stay the same.
 */

/** As the plugin stores tokens (`storeTokens: 'hashed'`): SHA-256, base64url without padding. */
export const hashAgentToken = (token: string): string =>
  createHash('sha256').update(token).digest('base64url')

/** A token is a few dozen characters: anything far longer is not one of ours. */
const MAX_TOKEN_LENGTH = 512

export function createAgentTokenVerifier(deps: {
  db: Db
  clock: Clock
  /** `<PUBLIC_URL>/mcp`: a token for another resource is refused. */
  resource: string
}): AgentTokenVerifier {
  return {
    async verify(token) {
      if (token === '' || token.length > MAX_TOKEN_LENGTH) return null
      const now = deps.clock.now()
      const [row] = await deps.db
        .select({
          userId: oauthAccessTokens.userId,
          organizationId: oauthAccessTokens.referenceId,
          clientId: oauthAccessTokens.clientId,
          scopes: oauthAccessTokens.scopes,
          expiresAt: oauthAccessTokens.expiresAt,
        })
        .from(oauthAccessTokens)
        .innerJoin(oauthClients, eq(oauthClients.clientId, oauthAccessTokens.clientId))
        .leftJoin(sessions, eq(sessions.id, oauthAccessTokens.sessionId))
        .where(
          and(
            eq(oauthAccessTokens.token, hashAgentToken(token)),
            gt(oauthAccessTokens.expiresAt, now),
            isNull(oauthAccessTokens.revoked),
            sql`${deps.resource} = any(${oauthAccessTokens.resources})`,
            sql`coalesce(${oauthClients.disabled}, false) = false`,
            or(isNull(oauthAccessTokens.sessionId), sql`${sessions.expiresAt} >= ${now}`),
          ),
        )
      if (!row?.userId || !row.organizationId) return null
      return {
        userId: row.userId,
        organizationId: row.organizationId,
        clientId: row.clientId,
        scopes: row.scopes,
        expiresAt: row.expiresAt,
      }
    },
  }
}
