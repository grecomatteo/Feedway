// The answers already given to an agent's write calls (spec agenti e MCP §8.5, plan 10 Task M3):
// an agent that repeats a call because the answer was slow gets the same answer, not a second
// post. One row per connection and key, in the agency's scope.

export interface IdempotencyKeyRef {
  organizationId: string
  connectionId: string
  key: string
}

export type IdempotencyClaim =
  /** The key is free: the call runs, then `complete` or `release`. */
  | { state: 'claimed' }
  /** The call is running now, in another request. */
  | { state: 'running'; tool: string; inputHash: string }
  | { state: 'done'; tool: string; inputHash: string; response: unknown }

export interface IdempotencyKeysRepository {
  /**
   * Takes the key for a call, or answers what holds it. An expired row counts as none. The row
   * claimed lives until `expiresAt`: a call that dies half way frees its key then.
   */
  claim(
    ref: IdempotencyKeyRef,
    call: { tool: string; inputHash: string; now: Date; expiresAt: Date },
  ): Promise<IdempotencyClaim>
  /**
   * Keeps the answer until `expiresAt`. `claimedAt` is the `now` of the claim: a call that ran past
   * its claim, whose key another call has taken since, changes nothing.
   */
  complete(
    ref: IdempotencyKeyRef,
    claimedAt: Date,
    response: unknown,
    expiresAt: Date,
  ): Promise<void>
  /** Frees the key of a call that failed, if the claim is still its own: the agent may try again. */
  release(ref: IdempotencyKeyRef, claimedAt: Date): Promise<void>
  /** System scope only (retention): every row expired before `before`; how many went. */
  deleteExpired(before: Date): Promise<number>
}
