import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { createAddressLimits } from '../server/public-host/address-limits.ts'
import { publicHostListener, type PublicEntry } from '../server/public-host/listener.ts'
import type { Deps } from '../server/utils/deps.ts'

// The public host and the database it shares with the panel (revisione tappa 4, P3): at most
// three lookups at once, the others are told to come back, so a burst of addresses cannot take
// the connections the panel needs.

let server: Server | null = null

afterEach(async () => {
  const s = server
  server = null
  if (s) await new Promise((resolve) => s.close(resolve))
})

const silent = { debug() {}, info() {}, warn() {}, error() {}, child: () => silent }

/** A host whose lookups wait for `open`. */
async function hostWithSlowLookups(
  limits = createAddressLimits(),
  entry: PublicEntry = { serves: 'all', address: 'forwarded' },
) {
  let open: () => void = () => undefined
  const opened = new Promise<void>((resolve) => (open = resolve))
  let lookups = 0
  const deps = {
    config: {
      publicUrl: new URL('https://media.example.ts.net'),
      mediaUrl: new URL('https://media.example.ts.net'),
    },
    ids: { newId: () => '00000000-0000-7000-8000-000000000000' },
    logger: silent,
    storage: {},
    uow: {
      runAsSystem: async () => {
        lookups += 1
        await opened
        return null
      },
    },
  } as unknown as Deps
  const s = createServer(publicHostListener(deps, limits, entry))
  server = s
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${String((s.address() as AddressInfo).port)}`
  return { url, open, lookups: () => lookups }
}

const token = (n: number) => `${String(n).padStart(2, '0')}${'a'.repeat(30)}.jpg`

const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } })

test('a fourth lookup at once is told to come back in a few seconds; the others answer', async () => {
  const host = await hostWithSlowLookups()
  const first = [1, 2, 3].map((n) =>
    fetch(`${host.url}/m/${token(n)}`, from(`203.0.113.${String(n)}`)),
  )
  await expect.poll(() => host.lookups()).toBe(3)
  const fourth = await fetch(`${host.url}/m/${token(4)}`, from('203.0.113.4'))
  expect(fourth.status).toBe(503)
  expect(fourth.headers.get('retry-after')).toBe('5')
  expect(host.lookups()).toBe(3)
  host.open()
  for (const r of await Promise.all(first)) expect(r.status).toBe(404)
  // the places are free again
  expect((await fetch(`${host.url}/m/${token(5)}`)).status).toBe(404)
})

test('robots.txt and a name of the wrong form never wait for a place', async () => {
  const host = await hostWithSlowLookups()
  const busy = [1, 2, 3].map((n) =>
    fetch(`${host.url}/m/${token(n)}`, from(`203.0.113.${String(n)}`)),
  )
  await expect.poll(() => host.lookups()).toBe(3)
  expect((await fetch(`${host.url}/robots.txt`)).status).toBe(200)
  expect((await fetch(`${host.url}/m/corto.jpg`)).status).toBe(404)
  host.open()
  await Promise.all(busy)
})

test('an address that keeps guessing pages is refused; the media are never limited (D-38)', async () => {
  const host = await hostWithSlowLookups(
    createAddressLimits({ requestsPerMinute: 100, missesPer10Minutes: 2, maxAddresses: 10 }),
  )
  host.open()
  // what a browser asks for on its own is no guess
  for (const path of ['/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'])
    expect((await fetch(`${host.url}${path}`, from('203.0.113.7'))).status).toBe(404)
  // a missing medium is no guess either: Meta fetches for every agency from shared addresses
  for (const n of [1, 2, 3])
    expect((await fetch(`${host.url}/m/${token(n)}`, from('203.0.113.7'))).status).toBe(404)
  expect((await fetch(`${host.url}/nulla`, from('203.0.113.7'))).status).toBe(404)
  expect((await fetch(`${host.url}/ancora-nulla`, from('203.0.113.7'))).status).toBe(404)
  const refused = await fetch(`${host.url}/altro`, from('203.0.113.7'))
  expect(refused.status).toBe(429)
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(500)
  // the media still answer for the same address
  expect((await fetch(`${host.url}/m/${token(4)}`, from('203.0.113.7'))).status).toBe(404)
  expect(host.lookups()).toBe(4)
  // another address is not touched
  expect((await fetch(`${host.url}/nulla`, from('203.0.113.8'))).status).toBe(404)
})

// security review 1.0, 3.1: one address cannot hold the places Meta needs for its fetches
test('an address waits for its own lookup before the next; the others still get theirs', async () => {
  const host = await hostWithSlowLookups()
  // every address of one /64 is the same client
  const flood = Array.from({ length: 20 }, (_, n) =>
    fetch(`${host.url}/m/${token(n + 10)}`, from(`2001:db8:1:2::${String(n + 1)}`)),
  )
  await expect.poll(() => host.lookups()).toBe(1)
  const meta = fetch(`${host.url}/m/${token(41)}`, from('198.51.100.20'))
  await expect.poll(() => host.lookups()).toBe(2)
  host.open()
  expect((await meta).status).toBe(404)
  const answers = (await Promise.all(flood)).map((r) => r.status)
  // one looked up, ten waited their turn, the rest were told to come back
  expect(answers.filter((s) => s === 404)).toHaveLength(11)
  expect(answers.filter((s) => s === 503)).toHaveLength(9)
  expect(host.lookups()).toBe(12)
})

test("Meta's fetches of a carousel from one address all answer, one after the other", async () => {
  const host = await hostWithSlowLookups()
  host.open()
  const carousel = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((n) => fetch(`${host.url}/m/${token(n)}`, from('198.51.100.20'))),
  )
  expect(carousel.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404])
})

// ADR 029: with a domain, Funnel serves only the files for Meta and the tunnel only the pages
const strict = () =>
  createAddressLimits({ requestsPerMinute: 100, missesPer10Minutes: 2, maxAddresses: 10 })

test('the Funnel entry of a domain answers only /m/* and robots.txt', async () => {
  const host = await hostWithSlowLookups(createAddressLimits(), {
    serves: 'media',
    address: 'forwarded',
  })
  host.open()
  expect((await fetch(`${host.url}/robots.txt`)).status).toBe(200)
  expect((await fetch(`${host.url}/m/${token(1)}`)).status).toBe(404)
  expect(host.lookups()).toBe(1)
  for (const path of [
    `/share/${'a'.repeat(43)}`,
    `/carica/${'a'.repeat(43)}`,
    '/.well-known/oauth-authorization-server',
    '/api/auth/oauth2/token',
  ])
    expect((await fetch(`${host.url}${path}`)).status).toBe(404)
  // nothing but the lookup of the file reached the database
  expect(host.lookups()).toBe(1)
})

test('the tunnel entry serves the pictures for Meta, never the videos, and nothing stays in the CDN', async () => {
  const host = await hostWithSlowLookups(createAddressLimits(), {
    serves: 'pages',
    address: 'cloudflare',
  })
  host.open()
  const picture = await fetch(`${host.url}/m/${token(1)}`)
  expect(picture.status).toBe(404)
  expect(picture.headers.get('cache-control')).toBe('no-store')
  expect(host.lookups()).toBe(1)
  for (const name of [token(1).replace('.jpg', '.mp4'), 'x.jpg/altro', `${token(1)}.mp4`])
    expect((await fetch(`${host.url}/m/${name}`)).status, name).toBe(404)
  expect(host.lookups()).toBe(1)
  expect((await fetch(`${host.url}/robots.txt`)).status).toBe(200)
})

test('on the tunnel the address is CF-Connecting-IP: a forged X-Forwarded-For changes nothing', async () => {
  const host = await hostWithSlowLookups(strict(), { serves: 'pages', address: 'cloudflare' })
  host.open()
  const as = (forwarded: string) => ({
    headers: { 'cf-connecting-ip': '198.51.100.9', 'x-forwarded-for': forwarded },
  })
  expect((await fetch(`${host.url}/nulla`, as('203.0.113.1'))).status).toBe(404)
  expect((await fetch(`${host.url}/nulla`, as('203.0.113.2'))).status).toBe(404)
  expect((await fetch(`${host.url}/nulla`, as('203.0.113.3'))).status).toBe(429)
  // another address for Cloudflare is another client
  const other = { headers: { 'cf-connecting-ip': '198.51.100.10' } }
  expect((await fetch(`${host.url}/nulla`, other)).status).toBe(404)
})

test('on Funnel a forged CF-Connecting-IP changes nothing', async () => {
  const host = await hostWithSlowLookups(strict())
  host.open()
  const as = (edge: string) => ({
    headers: { 'cf-connecting-ip': edge, 'x-forwarded-for': '203.0.113.50' },
  })
  expect((await fetch(`${host.url}/nulla`, as('198.51.100.1'))).status).toBe(404)
  expect((await fetch(`${host.url}/nulla`, as('198.51.100.2'))).status).toBe(404)
  expect((await fetch(`${host.url}/nulla`, as('198.51.100.3'))).status).toBe(429)
})

test("robots.txt lets Facebook's link previews in and keeps every other crawler out (C.4.4)", async () => {
  const host = await hostWithSlowLookups()
  host.open()
  const robots = await (await fetch(`${host.url}/robots.txt`)).text()
  // Facebook's crawler obeys robots.txt: without its own group the Debugger and Messenger read
  // nothing; the pages stay `noindex` by their header and meta tag
  expect(robots).toBe(
    'User-agent: facebookexternalhit\nAllow: /share/\nAllow: /carica/\nAllow: /m/\nDisallow: /\n\nUser-agent: *\nDisallow: /\n',
  )
})
