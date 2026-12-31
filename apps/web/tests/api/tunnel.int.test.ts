import { randomBytes, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createLocalDiskStorage } from '@app/infrastructure'
import { seed } from '@app/infrastructure/testing'
import { PANEL, PASSWORD, startApiEnv } from './identity-env.js'
import type { ApiEnv } from './identity-env.js'

// The domain (plan 12 Task 8, ADR 029): the panel on `app.<dominio>` through the Cloudflare
// tunnel, behind Cloudflare Access; the pages for clients and agents on `pub.<dominio>`, also
// through the tunnel; the files for Meta on Funnel, the pictures on the tunnel too; the tailnet's panel as a service door.
// Each entry is a port of its own: here every port answers only what its entry may.

const APP = 'https://app.esempio.test'
const PUB = 'https://pub.esempio.test'
const MEDIA = 'https://media.example.ts.net'
const AUD = 'd'.repeat(64)

let env: ApiEnv
let keys: Server
let issuer = ''
let signer: { privateKey: CryptoKey; kid: string }

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  signer = { privateKey, kid: 'prova' }
  const jwk = { ...(await exportJWK(publicKey)), kid: 'prova', alg: 'RS256' }
  // the team's keys, served where Access serves them
  keys = createServer((req, res) => {
    if (req.url !== '/cdn-cgi/access/certs') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }))
  })
  await new Promise<void>((resolve) => keys.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${String((keys.address() as AddressInfo).port)}`
  env = await startApiEnv('tunnel', {
    publicUrl: PUB,
    env: {
      PANEL_URL: APP,
      PANEL_SERVICE_URL: PANEL,
      MEDIA_URL: MEDIA,
      PANEL_ACCESS_TEAM: issuer,
      PANEL_ACCESS_AUD: AUD,
    },
  })
}, 180_000)

afterAll(async () => {
  await env.stop()
  await new Promise((resolve) => keys.close(resolve))
})

function accessToken(claims: { aud?: string; exp?: number | string } = {}) {
  return new SignJWT({ email: 'matteo@example.test' })
    .setProtectedHeader({ alg: 'RS256', kid: signer.kid })
    .setIssuer(issuer)
    .setAudience(claims.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(claims.exp ?? '1h')
    .sign(signer.privateKey)
}

const viaTunnel = async (path: string, init: RequestInit & { token?: string | null } = {}) => {
  const token = init.token === undefined ? await accessToken() : init.token
  const headers = new Headers(init.headers)
  if (token !== null) headers.set('cf-access-jwt-assertion', token)
  return fetch(env.web.panelTunnelUrl(path), { ...init, headers, redirect: 'manual' })
}

describe('the panel from the tunnel', () => {
  test('without the token of Access nothing answers, the sign-in page included', async () => {
    for (const path of [
      '/api/health',
      '/accedi',
      '/api/auth/get-session',
      '/manifest.webmanifest',
    ]) {
      const r = await viaTunnel(path, { token: null })
      expect(r.status, path).toBe(403)
      expect(r.headers.get('set-cookie'), path).toBeNull()
    }
  })

  test('a token of another application, an expired one or a forged one is refused', async () => {
    const past = Math.floor(Date.now() / 1000) - 60
    for (const token of [
      await accessToken({ aud: 'e'.repeat(64) }),
      await accessToken({ exp: past }),
      'eyJhbGciOiJub25lIn0.eyJhdWQiOiJkIn0.',
    ])
      expect((await viaTunnel('/api/health', { token })).status).toBe(403)
  })

  test('with the token of Access the panel answers, and its own sign-in still stands', async () => {
    expect((await viaTunnel('/api/health')).status).toBe(200)
    expect((await viaTunnel('/accedi')).status).toBe(200)
    const me = await viaTunnel('/api/v1/me', { headers: { 'x-app-request': '1' } })
    expect(me.status).toBe(401)
  })

  test('the service door on the tailnet answers without Access', async () => {
    expect((await fetch(env.web.url('/api/health'))).status).toBe(200)
  })

  test('from the tunnel the address is CF-Connecting-IP, never X-Forwarded-For', async () => {
    const tunnel = await viaTunnel('/__test/client-ip', {
      headers: { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '6.6.6.6' },
    })
    expect(await tunnel.json()).toEqual({ ip: '198.51.100.7' })
    // on the service door a forged CF-Connecting-IP is a header like any other
    const door = await fetch(env.web.url('/__test/client-ip'), {
      headers: { 'cf-connecting-ip': '6.6.6.6', 'x-forwarded-for': '100.64.0.9' },
    })
    expect(await door.json()).toEqual({ ip: '100.64.0.9' })
  })

  test('each entry accepts its own origin only', async () => {
    const org = await env.agency()
    const person = await env.person(org.id, 'admin')
    const signIn = (origin: string, door: 'tunnel' | 'service') => {
      const init = {
        method: 'POST',
        headers: { origin, 'x-app-request': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ email: person.email, password: PASSWORD }),
      }
      return door === 'tunnel'
        ? viaTunnel('/api/auth/sign-in/email', init)
        : fetch(env.web.url('/api/auth/sign-in/email'), init)
    }
    expect((await signIn(PANEL, 'tunnel')).status).toBe(403)
    expect((await signIn(APP, 'service')).status).toBe(403)
    expect((await signIn(APP, 'tunnel')).status).toBe(200)
    expect((await signIn(PANEL, 'service')).status).toBe(200)
  })
})

describe('the public pages and the files', () => {
  const token = 'a'.repeat(43)

  test('on Funnel only the files for Meta and robots.txt answer', async () => {
    expect((await fetch(env.web.publicUrl('/robots.txt'))).status).toBe(200)
    for (const path of [
      `/share/${token}`,
      `/carica/${token}`,
      '/.well-known/oauth-authorization-server',
    ]) {
      const r = await fetch(env.web.publicUrl(path))
      expect(r.status, path).toBe(404)
      expect(r.headers.get('content-type'), path).toMatch(/^text\/plain/)
    }
  })

  test('on the tunnel the pages answer, the videos for Meta and the panel do not', async () => {
    // an unknown link gets its page «non più attivo»: the entry serves it
    const share = await fetch(env.web.publicTunnelUrl(`/share/${token}`))
    expect(share.status).toBe(404)
    expect(share.headers.get('content-type')).toMatch(/^text\/html/)
    const upload = await fetch(env.web.publicTunnelUrl(`/carica/${token}`))
    expect(upload.headers.get('content-type')).toMatch(/^text\/html/)
    const metadata = await fetch(env.web.publicTunnelUrl('/.well-known/oauth-authorization-server'))
    expect(metadata.status).toBe(200)
    expect(((await metadata.json()) as { issuer: string }).issuer).toBe(`${PUB}/api/auth`)
    for (const path of [`/m/${'b'.repeat(32)}.mp4`, '/accedi', '/api/v1/me', '/_nuxt/x.js'])
      expect((await fetch(env.web.publicTunnelUrl(path))).status, path).toBe(404)
  })

  test('a picture for Meta comes whole from the tunnel and from Funnel; a video from Funnel only', async () => {
    const org = await env.agency()
    const person = await env.person(org.id, 'admin')
    const bytes = Buffer.from('una foto')
    const names = await seed(env.tdb.runtimeUrl, async (s) => {
      const workspaceId = await s.workspace(org.id)
      const copy = async (kind: 'image' | 'video', mime: string, ext: string) => {
        const publicToken = randomBytes(24).toString('base64url')
        const storageKey = `org/${org.id}/media/${randomUUID()}/${kind}.${ext}`
        await createLocalDiskStorage({ root: env.web.mediaRoot }).put(storageKey, bytes, {
          contentType: mime,
        })
        await s.media(org.id, workspaceId, {
          uploadedBy: person.userId,
          kind,
          storageKey: null,
          variants: [
            {
              purpose: kind === 'image' ? 'ig_feed' : 'reel',
              storageKey,
              mime,
              sizeBytes: bytes.length,
              publicToken,
            },
          ],
        })
        return `/m/${publicToken}.${ext}`
      }
      return {
        photo: await copy('image', 'image/jpeg', 'jpg'),
        video: await copy('video', 'video/mp4', 'mp4'),
      }
    })
    const tunnel = await fetch(env.web.publicTunnelUrl(names.photo))
    expect(tunnel.status).toBe(200)
    expect(tunnel.headers.get('content-type')).toBe('image/jpeg')
    expect(tunnel.headers.get('cache-control')).toBe('no-store')
    expect(tunnel.headers.get('set-cookie')).toBeNull()
    expect(Buffer.from(await tunnel.arrayBuffer())).toEqual(bytes)
    expect((await fetch(env.web.publicUrl(names.photo))).status).toBe(200)
    expect((await fetch(env.web.publicTunnelUrl(names.video))).status).toBe(404)
    expect((await fetch(env.web.publicUrl(names.video))).status).toBe(200)
  })
})
