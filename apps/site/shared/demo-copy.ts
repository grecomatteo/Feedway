/**
 * A copy of each «Richiedi una demo» request (ADR 016, test of 0.21.4): the email can be held back
 * or lost on its way to the mailbox after Cloudflare accepted it, and the contact with it. It stays
 * in the KV namespace of the limit (DEMO_LIMIT), readable only from the Cloudflare dashboard, and
 * KV deletes it by itself. The privacy notice states the same number of days.
 */
import type { DemoLimitStore } from './demo-limit.ts'
import type { DemoRequest } from './demo-request.ts'

export const COPY_DAYS = 30
/** In Italian: it is what Matteo looks for in the dashboard. */
export const COPY_PREFIX = 'richiesta:'

/** Never throws: without a namespace, or when KV fails, the email still goes. */
export async function keepDemoCopy(
  store: DemoLimitStore | undefined,
  request: DemoRequest,
  now: number,
): Promise<void> {
  if (!store) return
  try {
    const key = `${COPY_PREFIX}${new Date(now).toISOString()}:${crypto.randomUUID()}`
    await store.put(key, JSON.stringify(request, null, 2), {
      expirationTtl: COPY_DAYS * 86_400,
    })
  } catch {
    console.error('demo form: the copy of the request was not saved')
  }
}
