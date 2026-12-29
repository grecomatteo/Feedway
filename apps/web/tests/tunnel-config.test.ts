import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { FUNNEL_ENTRY } from '../server/public-host/listener.ts'

// The Cloudflare tunnel's rules live in the repository (ADR 029), not in Cloudflare's dashboard:
// here they are read as cloudflared reads them (the first rule whose name and path match) and
// checked against Funnel's rules and the web's entries, so a path cannot open on the domain
// without the CI seeing it.

const root = new URL('../../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')

interface Rule {
  hostname?: string
  path?: string
  service: string
}

const config = JSON.parse(read('docker/cloudflared/config.json')) as {
  tunnel: string
  'credentials-file': string
  ingress: Rule[]
}
const APP = 'app.esempio.it'
const PUB = 'pub.esempio.it'
const rules = config.ingress.map((r) => ({
  ...r,
  hostname: r.hostname?.replace('@PANEL_HOST@', APP).replace('@PUBLIC_HOST@', PUB),
}))

/** What cloudflared does with a request (its `tunnel ingress rule` gives the same). */
function route(host: string, path: string): string {
  const rule = rules.find(
    (r) =>
      (r.hostname === undefined || r.hostname === host) &&
      (r.path === undefined || new RegExp(r.path).test(path)),
  )
  return rule?.service ?? 'none'
}

const funnel = JSON.parse(read('docker/tailscale-public/serve.json')) as {
  Web: Record<string, { Handlers: Record<string, { Proxy: string }> }>
}
const handlers = Object.values(funnel.Web)[0]?.Handlers ?? {}
const media = JSON.parse(read('docker/tailscale-public/serve-media.json')) as typeof funnel
const mediaHandlers = Object.values(media.Web)[0]?.Handlers ?? {}

// Funnel's ports and the tunnel's, for the same entry (docker/compose.yml)
const TUNNEL_OF: Record<string, string> = { 'web:3001': 'web:3003', 'mcp:3100': 'mcp:3101' }
const compose = read('docker/compose.yml')

test('the tunnel and its credentials come from the files install.sh writes', () => {
  expect(config.tunnel).toBe('@TUNNEL_ID@')
  expect(config['credentials-file']).toBe('/run/secrets/cloudflared_credentials')
  expect(compose).toContain('./.state/cloudflared/config.yml:/etc/cloudflared/config.yml:ro')
})

test('the last rule refuses whatever no rule names', () => {
  expect(rules.at(-1)).toEqual({ service: 'http_status:404' })
  expect(route('altro.esempio.it', '/')).toBe('http_status:404')
  expect(route('esempio.it', '/accedi')).toBe('http_status:404')
})

test('the panel on the domain goes only to its tunnel port, behind Access', () => {
  for (const path of ['/', '/accedi', '/api/v1/me', '/_nuxt/app.js', '/m/x.jpg'])
    expect(route(APP, path), path).toBe('http://web:3002')
  expect(compose).toMatch(/PANEL_TUNNEL_PORT: 3002/)
})

test('every page Funnel served is on the domain, on the same entry through its tunnel port', () => {
  for (const [path, { Proxy }] of Object.entries(handlers)) {
    const target = new URL(Proxy).host
    const probe = path.endsWith('/') ? `${path}prova` : path
    // of the files for Meta only the pictures, below
    if (path === '/m/') continue
    expect(route(PUB, probe), path).toBe(`http://${TUNNEL_OF[target] ?? 'nessuno'}`)
  }
  expect(compose).toMatch(/PUBLIC_TUNNEL_PORT: 3003/)
  expect(compose).toMatch(/MCP_TUNNEL_PORT: 3101/)
})

test('of the files for Meta only the pictures are on the domain; the videos stay on Funnel', () => {
  const token = 'aB3_-'.repeat(6) + 'xy'
  expect(route(PUB, `/m/${token}.jpg`)).toBe('http://web:3003')
  for (const path of [
    `/m/${token}.mp4`,
    `/m/${token}.jpg/x`,
    `/m/${token}.jpg.mp4`,
    `/m/a/${token}.jpg`,
    `/x/m/${token}.jpg`,
    '/m/',
    '/m/.jpg',
  ])
    expect(route(PUB, path), path).toBe('http_status:404')
})

test('on the domain nothing of the panel opens without Access', () => {
  for (const path of [
    '/',
    '/accedi',
    '/api/v1/me',
    '/api/auth/sign-in/email',
    '/api/auth/get-session',
    '/_nuxt/app.js',
    '/manifest.webmanifest',
    '/m/abc.mp4',
    '/mcp/altro',
    '/sharex',
  ])
    expect(route(PUB, path), path).toBe('http_status:404')
})

test('no rule reaches the ports of Funnel or the tailnet', () => {
  const services = rules.map((r) => r.service)
  for (const port of ['web:3000', 'web:3001', 'mcp:3100'])
    expect(
      services.some((s) => s.includes(port)),
      port,
    ).toBe(false)
})

test("with a domain Funnel serves only the files for Meta, as the web's Funnel entry does", () => {
  expect(Object.keys(mediaHandlers).sort()).toEqual(['/m/', '/robots.txt'])
  for (const { Proxy } of Object.values(mediaHandlers)) expect(new URL(Proxy).host).toBe('web:3001')
  expect(FUNNEL_ENTRY.serves).toBe('all')
})

test('the tunnel reaches only the ports made for it, never the tailnet or Funnel ones', () => {
  // 3000 (no Access, trusts X-Forwarded-For), 3001 and 3100 are not for cloudflared
  const services = new Set(rules.map((r) => r.service))
  expect([...services].sort()).toEqual(
    ['http://mcp:3101', 'http://web:3002', 'http://web:3003', 'http_status:404'].sort(),
  )
  // the panel's port only for the panel's name
  for (const rule of rules)
    if (rule.service === 'http://web:3002')
      expect([rule.hostname, rule.path]).toEqual([APP, undefined])
})
