/**
 * The Pages Function of the «Richiedi una demo» form (ADR 016): it checks the form, applies the
 * limit and hands the request to the mail Worker (shared/demo-mailer.ts) through the service
 * binding DEMO_MAILER. It keeps a copy for 30 days (shared/demo-copy.ts) and sets no cookie. Whatever is missing or fails, the
 * person gets «Non siamo riusciti a inviare la richiesta», never a Cloudflare error page
 * (prova 0.21.1, point 14: error 1101 when a setting was missing).
 */
import { keepDemoCopy } from './demo-copy.ts'
import { takeDemoSlot, type DemoLimitStore } from './demo-limit.ts'
import { MAILER_HEALTH_PATH, MAILER_SEND_PATH } from './demo-mailer.ts'
import { parseDemoRequest } from './demo-request.ts'

/** The part of a service binding the function uses. */
export interface DemoMailer {
  fetch(input: string, init?: RequestInit): Promise<Response>
}

export interface DemoFunctionEnv {
  /** Service binding to the feedway-demo-mail Worker. */
  DEMO_MAILER?: DemoMailer
  /** KV namespace that counts the requests and keeps their copy; without it, neither. */
  DEMO_LIMIT?: DemoLimitStore
}

// the host is ignored by a service binding: the request goes straight to the Worker
const MAILER_ORIGIN = 'https://demo-mail.internal'

type Body = { ok: boolean; reason?: string; errors?: unknown }

export async function handleDemoPost(
  request: Request,
  env: DemoFunctionEnv,
  now: number,
): Promise<Response> {
  const wantsJson = (request.headers.get('accept') ?? '').includes('application/json')
  try {
    return await post(request, env, now, wantsJson)
  } catch (error) {
    console.error(`demo form: unexpected failure: ${error instanceof Error ? error.name : 'error'}`)
    return reply(wantsJson, 502, { ok: false, reason: 'unavailable' })
  }
}

async function post(
  request: Request,
  env: DemoFunctionEnv,
  now: number,
  wantsJson: boolean,
): Promise<Response> {
  let input: Record<string, unknown>
  try {
    // the form is urlencoded, both from the browser (no JS) and from the page's fetch
    input = Object.fromEntries(new URLSearchParams(await request.text()))
  } catch {
    return reply(wantsJson, 400, { ok: false, reason: 'invalid', errors: {} })
  }

  const parsed = parseDemoRequest(input, now)
  // a bot gets the same answer as a person, so it learns nothing
  if (!parsed.ok && parsed.reason === 'spam') return reply(wantsJson, 200, { ok: true })
  if (!parsed.ok) return reply(wantsJson, 422, parsed)

  // before the limit, so a missing setting does not use up anybody's requests
  const mailer = env.DEMO_MAILER
  if (typeof mailer?.fetch !== 'function') {
    console.error('demo form: the DEMO_MAILER service binding is missing')
    return reply(wantsJson, 503, { ok: false, reason: 'unavailable' })
  }

  // too many from one address or in a day: the same words as a send that failed («riprova»)
  const slot = await takeDemoSlot(env.DEMO_LIMIT, request.headers.get('cf-connecting-ip'), now)
  if (slot !== 'ok') return reply(wantsJson, 429, { ok: false, reason: 'unavailable' })

  // before the send, so the contact survives an email that fails or gets lost
  await keepDemoCopy(env.DEMO_LIMIT, parsed.request, now)

  let status: number
  try {
    const res = await mailer.fetch(`${MAILER_ORIGIN}${MAILER_SEND_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(parsed.request),
    })
    status = res.status
  } catch {
    status = 0
  }
  if (status !== 200) {
    console.error(
      `demo form: the mail worker answered ${status === 0 ? 'nothing' : String(status)}`,
    )
    return reply(wantsJson, 502, { ok: false, reason: 'unavailable' })
  }
  return reply(wantsJson, 200, { ok: true })
}

/** The part of the Cache API the readiness check uses (`caches.default` in Cloudflare). */
export interface DemoCheckCache {
  match(request: Request): Promise<Response | undefined>
  put(request: Request, response: Response): Promise<void>
}

/** How long a «ready» answer is reused, so repeated GETs do not reach the Worker. */
export const CHECK_CACHE_SECONDS = 60

/**
 * GET /api/richiesta-demo: whether the form can send, without sending anything. The site
 * workflow calls it after every publication. The answer names nothing of the configuration; the
 * Worker logs what is missing. Only «ready» is kept for a minute in the cache of the location
 * that answered: a kept «not ready» outlived the publication that fixed it (test of 0.21.4).
 */
export async function handleDemoCheck(
  request: Request,
  env: DemoFunctionEnv,
  cache?: DemoCheckCache,
): Promise<Response> {
  // the query is left out, so ?x=1 cannot step around the cache
  const key = new Request(new URL(new URL(request.url).pathname, request.url).toString())
  try {
    const cached = await cache?.match(key)
    if (cached) return readiness(((await cached.json()) as { ready?: unknown }).ready === true)
  } catch {
    // no cache, or an entry that does not read: ask the Worker
  }

  let ready = false
  if (typeof env.DEMO_MAILER?.fetch === 'function') {
    try {
      const res = await env.DEMO_MAILER.fetch(`${MAILER_ORIGIN}${MAILER_HEALTH_PATH}`)
      ready = res.status === 200
    } catch {
      ready = false
    }
  }
  if (!ready) return readiness(false)
  try {
    // stored as a 200 the cache keeps for a minute; the status is rebuilt from the body
    await cache?.put(
      key,
      new Response(JSON.stringify({ ready }), {
        headers: {
          'content-type': 'application/json',
          'cache-control': `public, max-age=${String(CHECK_CACHE_SECONDS)}`,
        },
      }),
    )
  } catch {
    // not cached: the next GET asks the Worker again
  }
  return readiness(ready)
}

function readiness(ready: boolean): Response {
  return new Response(JSON.stringify({ ready }), {
    status: ready ? 200 : 503,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** With JavaScript the page reads JSON; without it, the browser follows a redirect. */
function reply(json: boolean, status: number, body: Body): Response {
  if (json) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    })
  }
  const target = body.ok
    ? '/richiedi-una-demo/inviata'
    : body.reason === 'unavailable'
      ? '/richiedi-una-demo/non-inviata'
      : '/richiedi-una-demo/da-correggere'
  return new Response(null, {
    status: 303,
    headers: { location: target, 'cache-control': 'no-store' },
  })
}
