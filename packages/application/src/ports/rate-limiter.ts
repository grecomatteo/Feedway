import type { AttemptThrottle } from '@app/domain'

/**
 * Counters shared by every process, on the database. A key is used either for hits or for
 * failures: name them apart (`ip:…`, `login:…`).
 */
export interface RateLimiter {
  /** Fixed window: the count starts again `windowMs` after the window's first hit. */
  hit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; retryAfterMs: number }>
  /**
   * Whether a `hit` would pass now, without counting it: for allowances counted only once the
   * action really happened (an email that left). Two concurrent callers may both pass.
   */
  peek(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; retryAfterMs: number }>
  /**
   * The growing wait on an account (`loginDelayMs`, D-38): counts the attempt as a failure
   * before it is made, in one statement, only if the wait after the failures so far is over.
   * Concurrent attempts therefore never pass together. A success clears it with `reset`.
   * Failures whose last one is older than `forgetAfterMs` count as none.
   */
  reserveAttempt(
    key: string,
    throttle: AttemptThrottle,
  ): Promise<{ allowed: boolean; retryAfterMs: number }>
  /** Clears both the hits and the failures of the key. */
  reset(key: string): Promise<void>
  /** Deletes every counter not touched since `before` (retention): how many went. */
  deleteIdleBefore(before: Date): Promise<number>
}
