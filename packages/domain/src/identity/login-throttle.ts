/**
 * A growing wait after repeated failures: none for the first `freeAttempts`, then doubling
 * from `baseDelayMs` up to `maxDelayMs`. Failures stop counting `forgetAfterMs` after the last
 * one. The database applies the same rule in one statement (`RateLimiter.reserveAttempt`).
 */
export interface AttemptThrottle {
  freeAttempts: number
  baseDelayMs: number
  maxDelayMs: number
  forgetAfterMs: number
}

/** A day without new failures and the account's count starts again from zero. */
export const LOGIN_FAILURE_MEMORY_MS = 24 * 3600_000

/** Sign-ins with a password, per account (spec §15). */
export const LOGIN_THROTTLE: AttemptThrottle = Object.freeze({
  freeAttempts: 5,
  baseDelayMs: 30_000,
  maxDelayMs: 900_000,
  forgetAfterMs: LOGIN_FAILURE_MEMORY_MS,
})

/** Delay before the next attempt after `consecutiveFailures` (`throttle`, the sign-in's by default). */
export function loginDelayMs(
  consecutiveFailures: number,
  throttle: AttemptThrottle = LOGIN_THROTTLE,
): number {
  const { freeAttempts, baseDelayMs, maxDelayMs } = throttle
  // A broken counter fails closed.
  if (Number.isNaN(consecutiveFailures)) return maxDelayMs
  if (consecutiveFailures < freeAttempts) return 0
  const exponent = Math.min(consecutiveFailures - freeAttempts, 10)
  return Math.min(baseDelayMs * 2 ** exponent, maxDelayMs)
}
