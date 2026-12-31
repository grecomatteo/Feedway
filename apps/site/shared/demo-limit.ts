/**
 * The limit of the «Richiedi una demo» form (test of 0.20.0, B.6 and point 10): Cloudflare's
 * free plan has one rate limiting rule (already used by `pub`) and gives no rate limiter to Pages
 * Functions, so the function counts the requests itself in a KV namespace. Invisible to people
 * and without cookies, as the site promises; the address is kept only as a hash, for two hours.
 *
 * KV is eventually consistent (about a minute between locations): the counts are a brake on a
 * flood, not an exact limit. Only sends that passed the other checks are counted, so the daily
 * cap also bounds the writes (3 a request, with the copy of shared/demo-copy.ts) far below KV's free 1,000 a day.
 */

/** Requests from one address in an hour. */
export const PER_ADDRESS_PER_HOUR = 5
/** Requests from everybody in a day (Rome's day is not needed: UTC is enough for a brake). */
export const PER_DAY = 50

/** The part of a KV namespace the limit uses. */
export interface DemoLimitStore {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options: { expirationTtl: number }): Promise<void>
}

export type LimitResult = 'ok' | 'address' | 'day'

async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const countOf = (value: string | null) => {
  const n = Number(value ?? '0')
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/**
 * Counts one request and says whether it may go. Without a namespace (not bound yet) or when KV
 * fails, it lets the request go: the form must keep working, and the honeypot still applies.
 */
export async function takeDemoSlot(
  store: DemoLimitStore | undefined,
  address: string | null,
  now: number,
): Promise<LimitResult> {
  if (!store) return 'ok'
  try {
    const hour = Math.floor(now / 3_600_000)
    const day = new Date(now).toISOString().slice(0, 10)
    const dayKey = `day:${day}`
    const addressKey = address === null ? null : `ip:${String(hour)}:${await sha256(address)}`
    const [dayCount, addressCount] = await Promise.all([
      store.get(dayKey).then(countOf),
      addressKey === null ? Promise.resolve(0) : store.get(addressKey).then(countOf),
    ])
    if (dayCount >= PER_DAY) return 'day'
    if (addressCount >= PER_ADDRESS_PER_HOUR) return 'address'
    await Promise.all([
      store.put(dayKey, String(dayCount + 1), { expirationTtl: 2 * 86_400 }),
      ...(addressKey === null
        ? []
        : [store.put(addressKey, String(addressCount + 1), { expirationTtl: 2 * 3_600 })]),
    ])
    return 'ok'
  } catch {
    return 'ok'
  }
}
