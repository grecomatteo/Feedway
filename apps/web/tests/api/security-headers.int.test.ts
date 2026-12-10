import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { PANEL_COOKIES } from '@app/infrastructure'
import { startTestDatabase } from '@app/infrastructure/testing'
import type { TestDatabase } from '@app/infrastructure/testing'
import { startWeb } from './helpers.js'
import type { RunningWeb } from './helpers.js'

let tdb: TestDatabase
let web: RunningWeb

beforeAll(async () => {
  tdb = await startTestDatabase()
  web = await startWeb({
    DATABASE_URL: tdb.runtimeUrl,
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
    PANEL_URL: 'https://pannello.example.ts.net',
  })
}, 300_000)

afterAll(async () => {
  await web.stop()
  await tdb.stop()
})

test('security headers are present', async () => {
  const r = await fetch(web.url('/'))
  const csp = r.headers.get('content-security-policy') ?? ''
  expect(csp).toMatch(/script-src[^;]*'nonce-/)
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).toContain("object-src 'none'")
  // images: only ours; the clients' pictures are Feedway's copies, never Meta's addresses
  expect(csp).toMatch(/img-src 'self' data: blob:(;|$)/)
  expect(csp).not.toMatch(/fbcdn|cdninstagram/)
  // a video chosen for upload plays from the computer; the pieces' sha-256 is counted in a worker
  expect(csp).toMatch(/media-src 'self' blob:(;|$)/)
  expect(csp).toMatch(/worker-src 'self'(;|$)/)
  expect(r.headers.get('x-content-type-options')).toBe('nosniff')
  expect(r.headers.get('referrer-policy')).toBe('same-origin')
  expect(r.headers.get('permissions-policy')).toContain('camera=()')
})

test('hsts is sent when the panel url is https, once and with our value', async () => {
  // static files too: they are served before any middleware (ZAP, 0.19.0 test)
  for (const path of ['/api/health', '/', '/brand/favicon.svg', '/offline.html', '/sw.js']) {
    const r = await fetch(web.url(path))
    expect(r.headers.get('strict-transport-security'), path).toBe(
      'max-age=31536000; includeSubDomains',
    )
  }
})

/** A request with any method: fetch refuses TRACE. */
function send(method: string, path: string): Promise<{ status: number; allow: string | null }> {
  return new Promise((resolve, reject) => {
    const req = request(web.url(path), { method }, (res) => {
      res.resume()
      resolve({ status: res.statusCode ?? 0, allow: res.headers.allow ?? null })
    })
    req.on('error', reject)
    req.end()
  })
}

test('static files carry the permissions policy of the pages (ZAP, 0.19.0 test)', async () => {
  const page = (await fetch(web.url('/'))).headers.get('permissions-policy')
  expect(page).toBe('camera=(), display-capture=(), fullscreen=(), geolocation=(), microphone=()')
  const script = /\/_nuxt\/[\w.-]+\.js/.exec(await (await fetch(web.url('/accedi'))).text())?.[0]
  expect(script).toBeDefined()
  for (const path of [script ?? '', '/brand/favicon.svg', '/offline.html']) {
    const r = await fetch(web.url(path))
    expect(r.status, path).toBe(200)
    expect(r.headers.get('permissions-policy'), path).toBe(page)
  }
})

test('the offline page has a policy of its own: its one style, nothing else runs', async () => {
  const r = await fetch(web.url('/offline.html'))
  const csp = r.headers.get('content-security-policy') ?? ''
  expect(csp).toContain("default-src 'none'")
  expect(csp).toMatch(/style-src 'sha256-[\w+/=]+'(;|$)/)
  expect(csp).not.toContain('script-src')
  expect(csp).not.toContain('unsafe-inline')
  expect(csp).toContain("frame-ancestors 'none'")
})

test('pages and static files answer 405 to methods that would write (ZAP, 0.19.0 test)', async () => {
  for (const method of ['TRACE', 'PUT', 'DELETE', 'PATCH', 'POST']) {
    for (const path of ['/', '/accedi', '/qualche-agenzia/calendario', '/brand/favicon.svg']) {
      const r = await send(method, path)
      expect(r.status, `${method} ${path}`).toBe(405)
      expect(r.allow, `${method} ${path}`).toBe('GET, HEAD')
    }
  }
  // reading still works, and the API answers for itself
  expect((await fetch(web.url('/accedi'), { method: 'HEAD' })).status).toBe(200)
  expect((await fetch(web.url('/api/health'), { method: 'DELETE' })).status).not.toBe(200)
  expect(
    (await fetch(web.url('/api/health'), { method: 'DELETE' })).headers.get('allow'),
  ).toBeNull()
})

test('the installed app starts from the way in, which leads into the agency (2.2.1)', async () => {
  const manifest = (await (await fetch(web.url('/manifest.webmanifest'))).json()) as {
    id: string
    start_url: string
    scope: string
  }
  expect(manifest).toMatchObject({ id: '/', start_url: '/accedi', scope: '/' })
})

test('pages cannot be framed and no origin may read them', async () => {
  const r = await fetch(web.url('/'), { headers: { origin: 'http://localhost:3000' } })
  expect(r.headers.get('x-frame-options')).toBe('DENY')
  expect(r.headers.get('access-control-allow-origin')).toBeNull()
  const preflight = await fetch(web.url('/api/v1/security/lock'), {
    method: 'OPTIONS',
    headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'POST' },
  })
  expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
  expect(preflight.headers.get('access-control-allow-methods')).toBeNull()
})

test('pages and files go compressed when the browser takes it (plan 11 Task 7)', async () => {
  const page = await fetch(web.url('/accedi'), {
    headers: { accept: 'text/html', 'accept-encoding': 'br, gzip' },
  })
  expect(page.headers.get('content-encoding')).toBe('br')
  expect(page.headers.get('vary')?.toLowerCase()).toContain('accept-encoding')
  // the body is still the page (fetch decodes it)
  expect(await page.text()).toMatch(/^<!DOCTYPE html>/i)
  const script = /\/_nuxt\/[\w.-]+\.js/.exec(
    await (await fetch(web.url('/accedi'), { headers: { accept: 'text/html' } })).text(),
  )?.[0]
  expect(script).toBeDefined()
  const file = await fetch(web.url(script ?? ''), { headers: { 'accept-encoding': 'gzip' } })
  expect(file.headers.get('content-encoding')).toBe('gzip')
  // the error page is read by the server from its renderer: still a page, never bytes of brotli
  const missing = await fetch(web.url('/pagina/che-non-esiste'), {
    headers: { accept: 'text/html', 'accept-encoding': 'br, gzip' },
  })
  expect(missing.status).toBe(404)
  expect(await missing.text()).toMatch(/^<!DOCTYPE html>/i)
  // nothing asked, nothing compressed
  const plain = await fetch(web.url('/accedi'), {
    headers: { accept: 'text/html', 'accept-encoding': 'identity' },
  })
  expect(plain.headers.get('content-encoding')).toBeNull()
})

// security review 1.0, 9.1: a page sets only the cookies the privacy notice lists
test('the pages set no cookie outside the listed ones', async () => {
  const listed = PANEL_COOKIES.map((c) => c.name)
  for (const path of ['/', '/accedi', '/reimposta']) {
    const r = await fetch(web.url(path), { redirect: 'manual' })
    const names = r.headers.getSetCookie().map((c) => c.split('=')[0] ?? '')
    expect(
      names.filter((name) => !listed.includes(name)),
      path,
    ).toEqual([])
  }
})
