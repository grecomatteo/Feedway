import { DomainError } from '@app/domain'
import type { AgentCall } from '../mcp-tool.js'
import type { Clock } from '../ports/clock.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

/** A key the agent gives is kept a day (spec agenti e MCP §8.5). */
export const IDEMPOTENCY_KEY_KEEP_MS = 24 * 3_600_000
/** Without a key, the same input is the same call for two minutes: an immediate retry. */
export const IDEMPOTENCY_AUTO_KEEP_MS = 2 * 60_000
/** A call that dies half way frees its key after this. */
export const IDEMPOTENCY_RUNNING_MS = 5 * 60_000

export interface IdempotentCall {
  tool: string
  /** The agent's `idempotencyKey`; null: one is made from the tool and the input. */
  key: string | null
  /** A hash of the tool's input, as validated: the same call has the same hash. */
  inputHash: string
}

/**
 * Runs a write call once (spec agenti e MCP §8.5): the same key with the same input answers what
 * the first call answered; with another input it is an error the agent can fix. A failed call
 * frees its key, so the agent may try again. The answer is kept in the agency's scope.
 */
export async function runIdempotent<T>(
  deps: { uow: UnitOfWork; clock: Clock },
  call: AgentCall,
  what: IdempotentCall,
  run: () => Promise<T>,
): Promise<T> {
  const organizationId = call.organization.id
  const scope = { organizationId, userId: call.person.id }
  const ref = {
    organizationId,
    connectionId: call.connection.id,
    key: what.key ?? `auto:${what.tool}:${what.inputHash}`,
  }
  const now = deps.clock.now()
  const claim = await deps.uow.run(scope, (tx) =>
    tx.idempotencyKeys.claim(ref, {
      tool: what.tool,
      inputHash: what.inputHash,
      now,
      expiresAt: new Date(now.getTime() + IDEMPOTENCY_RUNNING_MS),
    }),
  )
  if (claim.state !== 'claimed') {
    if (claim.tool !== what.tool || claim.inputHash !== what.inputHash)
      throw new DomainError(
        'CONFLICT',
        'Questa chiave è già stata usata per un’altra richiesta: usane una nuova.',
        { reason: 'IDEMPOTENCY_KEY_REUSED' },
      )
    if (claim.state === 'running')
      throw new DomainError(
        'CONFLICT',
        'La stessa richiesta è ancora in corso: aspetta qualche secondo e riprova.',
        { reason: 'IDEMPOTENCY_IN_PROGRESS' },
      )
    return claim.response as T
  }
  let result: T
  try {
    result = await run()
  } catch (error) {
    await deps.uow.run(scope, (tx) => tx.idempotencyKeys.release(ref))
    throw error
  }
  const keep = what.key === null ? IDEMPOTENCY_AUTO_KEEP_MS : IDEMPOTENCY_KEY_KEEP_MS
  await deps.uow.run(scope, (tx) =>
    tx.idempotencyKeys.complete(ref, result, new Date(deps.clock.now().getTime() + keep)),
  )
  return result
}
