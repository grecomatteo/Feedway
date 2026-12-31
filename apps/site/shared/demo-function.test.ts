import { describe, expect, it, vi } from 'vitest'
import { handleDemoCheck, handleDemoPost, type DemoFunctionEnv } from './demo-function.ts'

const now = 1_800_000_000_000
const fields = {
  name: 'Paola Rossi',
  agency: 'Studio Aurora',
  email: 'paola@example.com',
  startedAt: String(now - 20_000),
}

function post(body: Record<string, string>, json = true): Request {
  return new Request('https://feedway.it/api/richiesta-demo', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(json ? { accept: 'application/json' } : {}),
      'cf-connecting-ip': '203.0.113.7',
    },
    body: new URLSearchParams(body).toString(),
  })
}

const answer =
  (body: string, status = 200) =>
  () =>
    Promise.resolve(new Response(body, { status }))

/** A service binding that records what it was asked. */
function mailer(reply: () => Promise<Response>) {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  return {
    calls,
    fetch: vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return reply()
    }),
  }
}

function quiet() {
  return vi.spyOn(console, 'error').mockImplementation(() => undefined)
}

describe('handleDemoPost', () => {
  it('hands a valid request to the mail worker and confirms', async () => {
    const m = mailer(answer('{"ok":true}'))
    const res = await handleDemoPost(post(fields), { DEMO_MAILER: m }, now)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(m.calls).toHaveLength(1)
    const [call] = m.calls
    expect(new URL(call?.url ?? '').pathname).toBe('/send')
    expect(call?.init?.method).toBe('POST')
    expect(JSON.parse(call?.init?.body as string)).toMatchObject({
      name: 'Paola Rossi',
      agency: 'Studio Aurora',
      email: 'paola@example.com',
    })
  })

  // prova 0.21.1, point 14: without the configuration the function threw (error 1101)
  it('answers «non inviata» without the mail worker, and does not throw', async () => {
    const error = quiet()
    const res = await handleDemoPost(post(fields), {}, now)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false, reason: 'unavailable' })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('redirects to «non inviata» without JavaScript when the worker is missing', async () => {
    const error = quiet()
    const res = await handleDemoPost(post(fields, false), {}, now)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/richiedi-una-demo/non-inviata')
    error.mockRestore()
  })

  it('answers «non inviata» when the worker refuses or cannot be reached', async () => {
    const error = quiet()
    for (const m of [mailer(answer('', 503)), mailer(() => Promise.reject(new Error('network')))]) {
      const res = await handleDemoPost(post(fields), { DEMO_MAILER: m }, now)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ ok: false, reason: 'unavailable' })
    }
    error.mockRestore()
  })

  it('does not count a request in the limit when the worker is missing', async () => {
    const error = quiet()
    const store = { get: vi.fn(() => Promise.resolve(null)), put: vi.fn(() => Promise.resolve()) }
    await handleDemoPost(post(fields), { DEMO_LIMIT: store }, now)
    expect(store.put).not.toHaveBeenCalled()
    error.mockRestore()
  })

  // shared/demo-limit.ts lets a request go when KV fails: the form keeps working
  it('still sends when the store fails, and logs nothing of the person', async () => {
    const error = quiet()
    const store = {
      get: vi.fn(() => Promise.reject(new Error('kv down'))),
      put: vi.fn(() => Promise.reject(new Error('kv down'))),
    }
    const m = mailer(answer('{"ok":true}'))
    const res = await handleDemoPost(post(fields), { DEMO_MAILER: m, DEMO_LIMIT: store }, now)
    expect(res.status).toBe(200)
    expect(m.calls).toHaveLength(1)
    const logged = error.mock.calls.flat().join(' ')
    expect(logged).toContain('copy of the request was not saved')
    expect(logged).not.toMatch(/paola|aurora/i)
    error.mockRestore()
  })

  it('keeps a copy for 30 days, even when the email does not go', async () => {
    const error = quiet()
    const puts: { key: string; value: string; ttl: number }[] = []
    const store = {
      get: () => Promise.resolve(null),
      put: (key: string, value: string, options: { expirationTtl: number }) => {
        puts.push({ key, value, ttl: options.expirationTtl })
        return Promise.resolve()
      },
    }
    const env = { DEMO_MAILER: mailer(answer('', 502)), DEMO_LIMIT: store }
    expect((await handleDemoPost(post(fields), env, now)).status).toBe(502)
    const copies = puts.filter((p) => p.key.startsWith('richiesta:'))
    expect(copies).toHaveLength(1)
    expect(copies[0]?.key).toContain(new Date(now).toISOString())
    expect(copies[0]?.ttl).toBe(30 * 86_400)
    expect(JSON.parse(copies[0]?.value ?? '')).toMatchObject({ email: 'paola@example.com' })
    error.mockRestore()
  })

  it('keeps no copy of a bot or of a request over the limit', async () => {
    const put = vi.fn(() => Promise.resolve())
    const env = {
      DEMO_MAILER: mailer(answer('{"ok":true}')),
      DEMO_LIMIT: { get: () => Promise.resolve('50'), put },
    }
    expect((await handleDemoPost(post({ ...fields, website: 'x' }), env, now)).status).toBe(200)
    expect((await handleDemoPost(post(fields), env, now)).status).toBe(429)
    expect(put).not.toHaveBeenCalled()
  })

  it('keeps 422 for missing fields and 200 for a bot, without calling the worker', async () => {
    const m = mailer(answer('{"ok":true}'))
    const env: DemoFunctionEnv = { DEMO_MAILER: m }
    expect((await handleDemoPost(post({ startedAt: fields.startedAt }), env, now)).status).toBe(422)
    expect((await handleDemoPost(post({ ...fields, website: 'x' }), env, now)).status).toBe(200)
    expect(m.calls).toHaveLength(0)
  })
})

const check = () => new Request('https://feedway.it/api/richiesta-demo')

/** An in-memory stand-in for caches.default. */
function memoryCache() {
  const entries = new Map<string, Response>()
  return {
    entries,
    match: (req: Request) => Promise.resolve(entries.get(req.url)?.clone()),
    put: (req: Request, res: Response) => {
      entries.set(req.url, res)
      return Promise.resolve()
    },
  }
}

describe('handleDemoCheck', () => {
  it('is ready when the worker says its configuration is complete', async () => {
    const m = mailer(answer('{"ready":true}'))
    const res = await handleDemoCheck(check(), { DEMO_MAILER: m })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ready: true })
    expect(new URL(m.calls[0]?.url ?? '').pathname).toBe('/health')
  })

  it('is not ready without the worker, or when the worker misses a setting', async () => {
    expect((await handleDemoCheck(check(), {})).status).toBe(503)
    const res = await handleDemoCheck(check(), {
      DEMO_MAILER: mailer(answer('{"ready":false}', 503)),
    })
    expect(res.status).toBe(503)
    // the public answer names nothing of the configuration
    expect(await res.json()).toEqual({ ready: false })
  })

  it('asks the worker once a minute at most, whatever the query', async () => {
    const cache = memoryCache()
    const m = mailer(answer('{"ready":true}'))
    const env: DemoFunctionEnv = { DEMO_MAILER: m }
    expect((await handleDemoCheck(check(), env, cache)).status).toBe(200)
    const again = await handleDemoCheck(
      new Request('https://feedway.it/api/richiesta-demo?x=1'),
      env,
      cache,
    )
    expect(again.status).toBe(200)
    expect(again.headers.get('cache-control')).toBe('no-store')
    expect(m.calls).toHaveLength(1)
    expect(
      cache.entries.get('https://feedway.it/api/richiesta-demo')?.headers.get('cache-control'),
    ).toBe('public, max-age=60')
  })

  // test of 0.21.4: a kept «not ready» was still served after the publication that fixed it
  it('does not keep a «not ready» answer', async () => {
    const cache = memoryCache()
    expect((await handleDemoCheck(check(), {}, cache)).status).toBe(503)
    const env: DemoFunctionEnv = { DEMO_MAILER: mailer(answer('{"ready":true}')) }
    expect((await handleDemoCheck(check(), env, cache)).status).toBe(200)
  })

  it('still answers when the cache fails', async () => {
    const broken = {
      match: () => Promise.reject(new Error('no cache')),
      put: () => Promise.reject(new Error('no cache')),
    }
    const res = await handleDemoCheck(
      check(),
      { DEMO_MAILER: mailer(answer('{"ready":true}')) },
      broken,
    )
    expect(res.status).toBe(200)
  })
})
