import { createHmac } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import {
  LOAD,
  META_MOCK,
  META_LATENCY_MS,
  metaLatency,
  startMetaMock,
  type MetaMock,
} from './index.ts'

// The load test's agencies (plan 11 Task 6): each system user sees only its own pages and
// profiles, publishes on them, and Meta's answer times apply when asked.

let mock: MetaMock | undefined

afterEach(async () => {
  await mock?.stop()
  mock = undefined
})

async function call(
  m: MetaMock,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  params: Record<string, string> = {},
) {
  const proof = createHmac('sha256', META_MOCK.app.secret).update(token).digest('hex')
  const url = new URL(`${m.url}/v25.0${path}`)
  url.searchParams.set('appsecret_proof', proof)
  const init: RequestInit = { method, headers: { authorization: `Bearer ${token}` } }
  if (method === 'GET') for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  else init.body = new URLSearchParams(params)
  const res = await fetch(url, init)
  return {
    status: res.status,
    body: (await res.json()) as { id?: string; data?: { id: string }[]; error?: { code: number } },
  }
}

test('each load agency sees its own pages and profiles, and publishes on them', async () => {
  mock = await startMetaMock({ load: { agencies: 3, pagesPerAgency: 2 } })
  const token = LOAD.token(1)
  const pages = await call(mock, token, 'GET', '/me/accounts', { fields: 'id,access_token' })
  expect(pages.body.data?.map((p) => p.id)).toEqual([LOAD.page(1, 0), LOAD.page(1, 1)])
  const profiles = await call(mock, token, 'GET', '/me/assigned_instagram_accounts', {
    fields: 'id,username',
  })
  expect(profiles.body.data).toEqual([
    { id: LOAD.instagram(1, 0), username: 'carico.2.1' },
    { id: LOAD.instagram(1, 1), username: 'carico.2.2' },
  ])
  // another agency's profile does not exist for this token
  const other = await call(mock, token, 'GET', `/${LOAD.instagram(2, 0)}`, { fields: 'id' })
  expect(other.body.error?.code).toBe(100)

  const ig = LOAD.instagram(1, 0)
  const created = await call(mock, token, 'POST', `/${ig}/media`, {
    image_url: `${mock.url}/pictures/forno.jpg`,
  })
  const published = await call(mock, token, 'POST', `/${ig}/media_publish`, {
    creation_id: created.body.id ?? '',
  })
  expect(published.status).toBe(200)
  // the fixtures are still there
  const fixture = await call(mock, META_MOCK.tokens.systemUser, 'GET', '/me/accounts', {
    fields: 'id',
  })
  expect(fixture.body.data?.map((p) => p.id)).toContain(META_MOCK.pages.withInstagram)
})

test('the load world survives a return to the initial data', async () => {
  mock = await startMetaMock({ load: { agencies: 1, pagesPerAgency: 1 } })
  mock.scenario('default')
  const pages = await call(mock, LOAD.token(0), 'GET', '/me/accounts', { fields: 'id' })
  expect(pages.body.data?.map((p) => p.id)).toEqual([LOAD.page(0, 0)])
})

test('with a latency, every Graph API call waits before its answer', async () => {
  mock = await startMetaMock({ latency: () => 150 })
  const started = Date.now()
  await call(mock, META_MOCK.tokens.systemUser, 'GET', '/me', { fields: 'id' })
  expect(Date.now() - started).toBeGreaterThanOrEqual(140)
})

test("Meta's times: publishing is the slowest call, reads the quickest, within 20 %", () => {
  const within = (value: number, base: number) => value >= base * 0.8 && value <= base * 1.2
  for (let i = 0; i < 50; i += 1) {
    expect(within(metaLatency('GET', '/123/content_publishing_limit'), META_LATENCY_MS.read)).toBe(
      true,
    )
    expect(within(metaLatency('POST', '/123/media'), META_LATENCY_MS.create)).toBe(true)
    expect(within(metaLatency('POST', '/123/media_publish'), META_LATENCY_MS.publish)).toBe(true)
    expect(within(metaLatency('POST', '/123/feed'), META_LATENCY_MS.publish)).toBe(true)
  }
})
