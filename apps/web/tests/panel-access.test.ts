import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createAccessCheck } from '../server/panel-tunnel/access.ts'

// ADR 029: the token Cloudflare Access puts on every request of the panel's tunnel. Checked with
// test keys served as Access serves them, so the rotation of the keys is the real code path.

const AUD = 'b'.repeat(64)
let issuer = ''
let served: JWK[] = []
let server: Server
let fetched = 0

async function keyPair(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'RS256' } }
}

let current: Awaited<ReturnType<typeof keyPair>>

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url !== '/cdn-cgi/access/certs') {
      res.writeHead(404).end()
      return
    }
    fetched += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ keys: served }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  current = await keyPair('uno')
  served = [current.jwk]
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

function sign(
  key: { kid: string; privateKey: CryptoKey },
  claims: { aud?: string; iss?: string; exp?: number | string } = {},
) {
  return new SignJWT({ email: 'matteo@example.test', type: 'app' })
    .setProtectedHeader({ alg: 'RS256', kid: key.kid })
    .setIssuer(claims.iss ?? issuer)
    .setAudience(claims.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(claims.exp ?? '1h')
    .sign(key.privateKey)
}

// no pause between two fetches of the keys, so a rotation is seen at once
const check = () => createAccessCheck({ issuer, audience: AUD }, { cooldownMs: 0 })

test('a token Access signed for this application passes', async () => {
  expect(await check()(await sign(current))).toBe(true)
})

test('no token, an empty one or garbage does not pass', async () => {
  const c = check()
  for (const token of [undefined, '', 'non-un-token', 'a.b.c']) expect(await c(token)).toBe(false)
})

test('a token of another application of the same team does not pass', async () => {
  expect(await check()(await sign(current, { aud: 'c'.repeat(64) }))).toBe(false)
})

test('a token of another team does not pass', async () => {
  expect(await check()(await sign(current, { iss: 'https://altro.cloudflareaccess.com' }))).toBe(
    false,
  )
})

test('an expired token does not pass', async () => {
  const past = Math.floor(Date.now() / 1000) - 3600
  expect(await check()(await sign(current, { exp: past }))).toBe(false)
})

test('a token signed with a key Access never published does not pass', async () => {
  const stranger = await keyPair('uno')
  expect(await check()(await sign(stranger))).toBe(false)
})

test('a token with no signature does not pass', async () => {
  const [head = '', body = ''] = (await sign(current)).split('.')
  const none = Buffer.from(JSON.stringify({ alg: 'none', kid: 'uno' })).toString('base64url')
  expect(await check()(`${none}.${body}.`)).toBe(false)
  expect(await check()(`${head}.${body}.`)).toBe(false)
})

test('after Access rotates its keys, the new key is fetched and its tokens pass', async () => {
  const c = check()
  expect(await c(await sign(current))).toBe(true)
  const before = fetched
  const next = await keyPair('due')
  served = [next.jwk, current.jwk]
  expect(await c(await sign(next))).toBe(true)
  expect(fetched).toBe(before + 1)
  // the old key, still published for a while, still works; once gone, so are its tokens
  expect(await c(await sign(current))).toBe(true)
  const old = current
  current = next
  served = [next.jwk]
  const later = check()
  expect(await later(await sign(current))).toBe(true)
  expect(await later(await sign(old))).toBe(false)
})
