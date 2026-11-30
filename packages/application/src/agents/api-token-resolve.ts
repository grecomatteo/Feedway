import { isApiTokenFormat } from '@app/domain'
import type { ApiTokenRecord } from '../ports/api-tokens.js'
import type { Clock } from '../ports/clock.js'
import type { TokenService } from '../ports/token-service.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// The one read of a personal token without a scope (plan 10 Task M9): a token names a person in
// any agency, so its hash is looked up in the system scope, and only the token's own row comes
// out of it. Everything else is read in the agency's own scope (`startApiTokenCall`). Listed in
// the ESLint rule on `runAsSystem`.

/**
 * The token behind a bearer, if it is one of ours, not revoked and not expired; null otherwise.
 * The hash is looked up for every token of the right form, so an unknown one costs the same as
 * a revoked one.
 */
export async function resolveApiToken(
  deps: { uow: UnitOfWork; clock: Clock; tokens: Pick<TokenService, 'hash'> },
  token: string,
): Promise<ApiTokenRecord | null> {
  if (!isApiTokenFormat(token)) return null
  const found = await deps.uow.runAsSystem(
    'personal token by its hash',
    (tx) => tx.apiTokens.findByHash(deps.tokens.hash(token)),
    { routine: true },
  )
  if (!found || found.revokedAt !== null) return null
  if (found.expiresAt !== null && found.expiresAt.getTime() <= deps.clock.now().getTime())
    return null
  return found
}
