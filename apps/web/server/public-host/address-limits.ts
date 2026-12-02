/**
 * Limits per client address on the public entry (D-38, D-08): Funnel passes the real address
 * (checked at the 0.16.0 test), so a burst from one address is refused before it reaches the
 * database. Kept in memory: one web process serves the entry, and a restart forgets them,
 * which is fine for limits this short.
 *
 * - every request: `requestsPerMinute`, enough for a client opening its page with every
 *   thumbnail and a video played in ranges, and for Meta fetching a carousel;
 * - misses (a 404: a name that is no file, link or upload page): `missesPer10Minutes`, after
 *   which the address gets nothing for the rest of the window. Guessing names is the abuse
 *   the entry is open to, and nobody with a real link misses that often.
 */
export interface AddressLimits {
  /** Whether a request from `address` may go on; null: the address is unknown, never limited. */
  check(
    address: string | null,
    now: number,
  ):
    { allowed: true } | { allowed: false; retryAfterSeconds: number; reason: 'requests' | 'misses' }
  /** A request that found nothing. */
  miss(address: string | null, now: number): void
}

interface Counter {
  requestsFrom: number
  requests: number
  missesFrom: number
  misses: number
}

export interface AddressLimitSettings {
  requestsPerMinute: number
  missesPer10Minutes: number
  maxAddresses: number
}

export const PUBLIC_LIMITS: Readonly<AddressLimitSettings> = Object.freeze({
  requestsPerMinute: 600,
  missesPer10Minutes: 30,
  /** Addresses remembered at once: beyond, the oldest go first. */
  maxAddresses: 20_000,
})

const MINUTE = 60_000
const TEN_MINUTES = 10 * MINUTE

export function createAddressLimits(
  limits: Readonly<AddressLimitSettings> = PUBLIC_LIMITS,
): AddressLimits {
  const counters = new Map<string, Counter>()

  function counterOf(address: string, now: number): Counter {
    let counter = counters.get(address)
    if (counter === undefined) {
      if (counters.size >= limits.maxAddresses) {
        for (const [key, c] of counters)
          if (c.requestsFrom + MINUTE <= now && c.missesFrom + TEN_MINUTES <= now)
            counters.delete(key)
        // still full: the oldest entry makes room (a Map keeps insertion order)
        const oldest = counters.keys().next()
        if (counters.size >= limits.maxAddresses && !oldest.done) counters.delete(oldest.value)
      }
      counter = { requestsFrom: now, requests: 0, missesFrom: now, misses: 0 }
      counters.set(address, counter)
    }
    if (counter.requestsFrom + MINUTE <= now) {
      counter.requestsFrom = now
      counter.requests = 0
    }
    if (counter.missesFrom + TEN_MINUTES <= now) {
      counter.missesFrom = now
      counter.misses = 0
    }
    return counter
  }

  const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000))

  return {
    check(address, now) {
      if (address === null) return { allowed: true }
      const counter = counterOf(address, now)
      if (counter.misses >= limits.missesPer10Minutes)
        return {
          allowed: false,
          reason: 'misses',
          retryAfterSeconds: seconds(counter.missesFrom + TEN_MINUTES - now),
        }
      counter.requests += 1
      if (counter.requests > limits.requestsPerMinute)
        return {
          allowed: false,
          reason: 'requests',
          retryAfterSeconds: seconds(counter.requestsFrom + MINUTE - now),
        }
      return { allowed: true }
    },
    miss(address, now) {
      if (address === null) return
      counterOf(address, now).misses += 1
    },
  }
}
