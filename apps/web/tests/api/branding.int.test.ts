import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { AGENCY_LOGO_CID, EMAIL_LOGO_CID, emailLogoFor } from '@app/application'
import {
  TEST_MAIL_DIR,
  createAvatarProcessor,
  createLocalDiskStorage,
  readFileMailbox,
} from '@app/infrastructure'
import { imageInfo, transparentLogoPng } from '@app/infrastructure/testing'
import { errorCodeOf, startApiEnv } from './identity-env.js'
import type { ApiEnv, Person } from './identity-env.js'

let env: ApiEnv
let a: { id: string; slug: string }, suspended: { id: string; slug: string }
let owner: Person
const cookies = { owner: '', admin: '', member: '', ownerOfSuspended: '' }

beforeAll(async () => {
  env = await startApiEnv('branding')
  a = await env.agency()
  suspended = await env.agency({ status: 'suspended' })
  owner = await env.person(a.id, 'owner')
  const admin = await env.person(a.id, 'admin')
  const member = await env.person(a.id, 'member')
  const ownerOfSuspended = await env.person(suspended.id, 'owner')
  for (const p of [owner, admin, ownerOfSuspended]) await env.addPasskey(p.userId)
  cookies.owner = await env.strongSignIn(owner)
  cookies.admin = await env.strongSignIn(admin)
  cookies.member = await env.signIn(member)
  cookies.ownerOfSuspended = await env.strongSignIn(ownerOfSuspended)
  for (const c of [cookies.owner, cookies.admin, cookies.ownerOfSuspended]) await env.reauth(c)
}, 300_000)

afterAll(async () => {
  await env.stop()
})

const path = (slug = a.slug) => `/api/v1/orgs/${slug}/branding`
const patch = (body: unknown, cookie = cookies.owner, slug = a.slug) =>
  env.call('PATCH', path(slug), body, { cookie })

interface Branding {
  primaryColor: string | null
  color: string
  onColor: 'light' | 'dark'
  emailFooter: string | null
}

const auditFields = async () => {
  const { rows } = await env.admin.pool.query<{ data: { fields: string[] } }>(
    `select data from audit_log where action = 'organization.branding_changed'
       and organization_id = $1 order by created_at`,
    [a.id],
  )
  return rows.map((r) => r.data.fields)
}

test('every member reads the look: Feedway’s orange with charcoal text until chosen', async () => {
  const r = await env.call('GET', path(), undefined, { cookie: cookies.member })
  expect(r.status).toBe(200)
  expect(await r.json()).toEqual({
    primaryColor: null,
    color: '#ff762e',
    onColor: 'dark',
    emailFooter: null,
  })
})

test('an Admin or a Member does not change it; the Owner needs a recent reauth', async () => {
  for (const cookie of [cookies.admin, cookies.member]) {
    const r = await patch({ primaryColor: '#1565c0' }, cookie)
    expect(r.status).toBe(403)
    expect(await errorCodeOf(r)).toBe('FORBIDDEN')
  }
  const fresh = await env.strongSignIn(owner)
  const r = await patch({ primaryColor: '#1565c0' }, fresh)
  expect(r.status).toBe(403)
  expect(await errorCodeOf(r)).toBe('REAUTH_REQUIRED')
  expect(await auditFields()).toEqual([])
})

test('a suspended agency keeps its look', async () => {
  const r = await patch({ primaryColor: '#1565c0' }, cookies.ownerOfSuspended, suspended.slug)
  expect(r.status).toBe(403)
  expect(await errorCodeOf(r)).toBe('ORGANIZATION_SUSPENDED')
})

test('the Owner sets a dark blue: the server picks white text and logs the change', async () => {
  const r = await patch({
    primaryColor: '#1A237E',
    emailFooter: '  Agenzia Rossi\n\n\n\n<b>Via Roma 1</b>  ',
  })
  expect(r.status, await r.clone().text()).toBe(200)
  const saved = (await r.json()) as Branding
  expect(saved).toEqual({
    primaryColor: '#1a237e',
    color: '#1a237e',
    onColor: 'light',
    emailFooter: 'Agenzia Rossi\n\n<b>Via Roma 1</b>',
  })
  // the same values again: nothing changes, nothing logged
  expect((await patch({ primaryColor: '#1a237e' })).status).toBe(200)
  // a missing key stays, null goes back to the default
  const back = (await (await patch({ emailFooter: null })).json()) as Branding
  expect(back).toMatchObject({ primaryColor: '#1a237e', emailFooter: null })
  expect(await auditFields()).toEqual([['primaryColor', 'emailFooter'], ['emailFooter']])
})

test('a mid grey is refused by the server and nothing changes', async () => {
  const r = await patch({ primaryColor: '#808080', emailFooter: 'Non salvato' })
  expect(r.status).toBe(422)
  expect(await errorCodeOf(r)).toBe('BRAND_COLOR_LOW_CONTRAST')
  const bad = await patch({ primaryColor: 'blu' })
  expect(bad.status).toBe(422)
  expect(await errorCodeOf(bad)).toBe('VALIDATION')
  const long = await patch({ emailFooter: 'a'.repeat(301) })
  expect(long.status).toBe(422)
  const now = (await (
    await env.call('GET', path(), undefined, { cookie: cookies.admin })
  ).json()) as Branding
  expect(now).toMatchObject({ primaryColor: '#1a237e', emailFooter: null })
})

test('a logo from before the PNG copy gets one at its first email, then keeps it', async () => {
  const form = new FormData()
  const bytes = await transparentLogoPng(600, 200)
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'logo.png')
  const up = await env.call('POST', `/api/v1/orgs/${a.slug}/logo`, form, { cookie: cookies.owner })
  const { stagingId } = (await up.json()) as { stagingId: string }
  const ok = await env.call(
    'POST',
    `/api/v1/orgs/${a.slug}/logo/confirm`,
    { stagingId },
    { cookie: cookies.owner },
  )
  expect(ok.status).toBe(200)
  const { rows } = await env.admin.pool.query<{ logo_key: string }>(
    'select logo_key from branding where organization_id = $1',
    [a.id],
  )
  const key = rows[0]?.logo_key ?? ''
  const pngPath = join(env.web.mediaRoot, `${key}.png`)
  // the upload made it; take it away as for a logo of before stage 10
  expect((await stat(pngPath)).size).toBeGreaterThan(0)
  await rm(pngPath)
  const deps = {
    storage: createLocalDiskStorage({ root: env.web.mediaRoot }),
    images: createAvatarProcessor(),
  }
  const png = await emailLogoFor(deps, key)
  expect(await imageInfo(png ?? Buffer.alloc(0))).toMatchObject({
    format: 'png',
    width: 256,
    height: 256,
    hasAlpha: true,
  })
  // kept: the next email reads it, the same bytes
  expect((await stat(pngPath)).isFile()).toBe(true)
  expect(await emailLogoFor(deps, key)).toEqual(png)
  expect(await emailLogoFor(deps, null)).toBeNull()
  expect(await emailLogoFor(deps, `org/${a.id}/logo/${'0'.repeat(64)}`)).toBeNull()
})

test('an invite of the agency leaves with its logo, colour and «Inviato con Feedway»', async () => {
  const email = `brand-${crypto.randomUUID().slice(0, 8)}@example.test`
  const r = await env.call(
    'POST',
    `/api/v1/orgs/${a.slug}/invites`,
    { email, orgRole: 'member' },
    { cookie: cookies.owner },
  )
  expect(r.status, await r.clone().text()).toBe(200)
  const message = (await readFileMailbox(TEST_MAIL_DIR)).find((m) => m.to === email)
  expect(message?.html).toContain(`src="cid:${AGENCY_LOGO_CID}"`)
  expect(message?.html).not.toContain(`cid:${EMAIL_LOGO_CID}`)
  expect(message?.html).toContain('background-color:#1a237e')
  expect(message?.text).toContain('Inviato con Feedway')
  expect(message?.images?.map((i) => i.cid)).toEqual([AGENCY_LOGO_CID])
})
