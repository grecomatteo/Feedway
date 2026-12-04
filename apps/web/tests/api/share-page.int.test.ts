import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createLocalDiskStorage } from '@app/infrastructure'
import { seed, withScope } from '@app/infrastructure/testing'
import { startApiEnv } from './identity-env.js'
import type { ApiEnv, Person } from './identity-env.js'

// The client's page on the public entry (plan 10 Task 5, P1–P3, «Isolamento»): the calendar,
// a post, its files and logos only under the token of an active link; the same «non più
// attivo» page for every link that is not; the password with its cookie and its limit; the
// openings counted once a minute; nothing of the panel, nothing internal.

const PUBLIC = 'https://pubblico.example.test'
const HOUR = 3_600_000

let env: ApiEnv
let org: { id: string; slug: string }
let manager: Person
let cookie = ''
let forno: string, gino: string

const BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))

const pub = (path: string, init: RequestInit = {}) =>
  fetch(env.web.publicUrl(path), { redirect: 'manual', ...init })

async function newLink(body: Record<string, unknown> = {}, workspaceId = forno) {
  const r = await env.call(
    'POST',
    `/api/v1/orgs/${org.slug}/workspaces/${workspaceId}/share-links`,
    { label: 'Per Marco', ...body },
    { cookie },
  )
  const json = (await r.json()) as { id: string; url: string }
  expect(r.status, JSON.stringify(json)).toBe(200)
  return { id: json.id, path: new URL(json.url).pathname }
}

const patchLink = (id: string, body: Record<string, unknown>, workspaceId = forno) =>
  env.call('PATCH', `/api/v1/orgs/${org.slug}/workspaces/${workspaceId}/share-links/${id}`, body, {
    cookie,
  })

/** A file of the workspace with its thumbnail and, for a video, its preview. */
async function file(workspaceId: string, kind: 'image' | 'video' = 'image') {
  const id = randomUUID()
  const storage = createLocalDiskStorage({ root: env.web.mediaRoot })
  const copies = [
    { purpose: 'thumbnail', mime: 'image/jpeg', ext: 'jpg' },
    ...(kind === 'video' ? [{ purpose: 'preview', mime: 'video/mp4', ext: 'mp4' }] : []),
  ]
  const keyOf = (ext: string, purpose: string) => `org/${org.id}/media/${id}/${purpose}.${ext}`
  for (const c of copies) await storage.put(keyOf(c.ext, c.purpose), BYTES, { contentType: c.mime })
  return seed(env.tdb.runtimeUrl, (s) =>
    s.media(org.id, workspaceId, {
      uploadedBy: manager.userId,
      kind,
      storageKey: null,
      variants: copies.map((c) => ({
        purpose: c.purpose,
        storageKey: keyOf(c.ext, c.purpose),
        mime: c.mime,
        sizeBytes: BYTES.length,
        publicToken: null,
      })),
    }),
  )
}

/** A post of the workspace with these files, at `at`. */
async function post(
  workspaceId: string,
  at: Date,
  mediaIds: string[],
  opts: { status?: string; caption?: string; type?: string } = {},
) {
  const id = randomUUID()
  await env.admin.pool.query(
    `insert into posts (id, organization_id, workspace_id, type, caption, status, scheduled_at,
                        options, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, '{"shareToFeed":true,"choices":[]}', $8, $8)`,
    [
      id,
      org.id,
      workspaceId,
      opts.type ?? 'photo',
      opts.caption ?? 'Il pane del mattino',
      opts.status ?? 'scheduled',
      at,
      manager.userId,
    ],
  )
  for (const [position, mediaId] of mediaIds.entries())
    await env.admin.pool.query(
      `insert into post_media (organization_id, workspace_id, post_id, position, media_id)
       values ($1, $2, $3, $4, $5)`,
      [org.id, workspaceId, id, position, mediaId],
    )
  return id
}

const soon = () => new Date(Date.now() + 2 * HOUR)

beforeAll(async () => {
  env = await startApiEnv('share-page', { publicUrl: PUBLIC })
  org = await env.agency()
  manager = await env.person(org.id, 'member')
  ;({ forno, gino } = await seed(env.tdb.runtimeUrl, async (s) => {
    const f = await s.workspace(org.id, { name: 'Forno Luce' })
    const g = await s.workspace(org.id, { name: 'Pizzeria Da Gino' })
    for (const ws of [f, g]) await s.workspaceMember(org.id, ws, manager.userId, 'manager')
    return { forno: f, gino: g }
  }))
  cookie = await env.signIn(manager)
}, 300_000)

afterAll(async () => {
  await env.stop()
})

describe('an active link', () => {
  test('shows the client’s calendar, with only what the client may see', async () => {
    const photo = await file(forno)
    const shown = await post(forno, soon(), [photo], { caption: 'Il pane <b>caldo</b>' })
    const draft = await post(forno, soon(), [], { status: 'draft', caption: 'Bozza segreta' })
    await env.admin.pool.query(
      `insert into post_notes (id, organization_id, workspace_id, post_id, author_id, body)
       values ($1, $2, $3, $4, $5, 'Nota interna per il team')`,
      [randomUUID(), org.id, forno, shown, manager.userId],
    )
    const link = await newLink()
    const r = await pub(link.path, { headers: { cookie } })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    expect(r.headers.getSetCookie()).toEqual([])
    const csp = r.headers.get('content-security-policy') ?? ''
    expect(csp).toMatch(/^default-src 'none'; img-src 'self'; media-src 'self'; style-src 'sha256-/)
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toContain('unsafe')
    const page = await r.text()
    expect(page).toContain('Forno Luce')
    expect(page).toContain(`${link.path}/post/${shown}`)
    expect(page).toContain(`${link.path}/f/${photo}.jpg`)
    // escaped, never markup
    expect(page).toContain('Il pane &lt;b&gt;caldo&lt;/b&gt;')
    for (const hidden of [draft, 'Bozza segreta', 'Nota interna', manager.email, 'Per Marco'])
      expect(page).not.toContain(hidden)
  })

  test('counts its openings once a minute', async () => {
    const link = await newLink()
    await pub(link.path)
    await pub(link.path)
    await pub(link.path, { method: 'HEAD' })
    const { rows } = await env.admin.pool.query<{ view_count: number }>(
      'select view_count from share_links where id = $1',
      [link.id],
    )
    expect(rows[0]?.view_count).toBe(1)
  })

  test('opens a post on its page; a post it does not show goes back to the calendar', async () => {
    const video = await file(forno, 'video')
    const reel = await post(forno, soon(), [video], { type: 'reel', caption: 'Il forno acceso' })
    const other = await post(gino, soon(), [])
    const link = await newLink()
    const r = await pub(`${link.path}/post/${reel}`)
    expect(r.status).toBe(200)
    const page = await r.text()
    expect(page).toContain('Il forno acceso')
    expect(page).toContain(`${link.path}/f/${video}.mp4`)
    expect(page).toContain(`poster="${link.path}/f/${video}.jpg"`)
    for (const id of [other, randomUUID(), 'not-a-post']) {
      const away = await pub(`${link.path}/post/${id}`)
      expect(away.status, id).toBe(303)
      expect(away.headers.get('location'), id).toBe(link.path)
    }
  })

  test('serves the files of the posts it shows, by ranges, and nothing else', async () => {
    const photo = await file(forno)
    const video = await file(forno, 'video')
    await post(forno, soon(), [photo, video], { type: 'carousel' })
    const ginoPhoto = await file(gino)
    await post(gino, soon(), [ginoPhoto])
    const draftPhoto = await file(forno)
    await post(forno, soon(), [draftPhoto], { status: 'draft' })
    const loose = await file(forno)
    const link = await newLink()
    const jpg = await pub(`${link.path}/f/${photo}.jpg`)
    expect(jpg.status).toBe(200)
    expect(jpg.headers.get('content-type')).toBe('image/jpeg')
    expect(jpg.headers.get('cache-control')).toBe('private, no-cache')
    expect(jpg.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(Buffer.from(await jpg.arrayBuffer())).toEqual(BYTES)
    const part = await pub(`${link.path}/f/${video}.mp4`, { headers: { range: 'bytes=10-19' } })
    expect(part.status).toBe(206)
    expect(Buffer.from(await part.arrayBuffer())).toEqual(BYTES.subarray(10, 20))
    for (const name of [
      `${photo}.mp4`,
      `${ginoPhoto}.jpg`,
      `${draftPhoto}.jpg`,
      `${loose}.jpg`,
      `${randomUUID()}.jpg`,
      `${photo}.png`,
      'x.jpg',
    ]) {
      const r = await pub(`${link.path}/f/${name}`)
      expect(r.status, name).toBe(404)
      expect(await r.text(), name).toBe('Not Found')
    }
    // «Anteprime» off: no file, and the page has none
    expect((await patchLink(link.id, { options: { previews: false } })).status).toBe(200)
    expect((await pub(`${link.path}/f/${photo}.jpg`)).status).toBe(404)
    expect(await (await pub(link.path)).text()).not.toContain(`/f/${photo}`)
  })

  test('the logos: 404 without one, never under a link that is not active', async () => {
    const link = await newLink()
    for (const name of ['agenzia.webp', 'cliente.webp', 'altro.webp']) {
      const r = await pub(`${link.path}/logo/${name}`)
      expect(r.status, name).toBe(404)
    }
    const mark = await pub('/share/_/feedway.svg')
    expect(mark.status).toBe(200)
    expect(mark.headers.get('content-type')).toBe('image/svg+xml')
    expect(await mark.text()).toContain('<svg')
  })

  test('takes no other method', async () => {
    const link = await newLink()
    for (const [path, method] of [
      [link.path, 'PUT'],
      [`${link.path}/post/${randomUUID()}`, 'POST'],
      [`${link.path}/f/${randomUUID()}.jpg`, 'DELETE'],
    ] as const) {
      const r = await pub(path, { method })
      expect(r.status, `${method} ${path}`).toBe(405)
    }
  })
})

describe('a link that is not active', () => {
  async function expectGone(path: string) {
    const r = await pub(path)
    expect(r.status, path).toBe(404)
    expect(r.headers.get('content-type'), path).toBe('text/html; charset=utf-8')
    expect(await r.text(), path).toContain('Questo link non è più attivo')
  }

  test('revoked, expired, unknown or of an archived client: the same page, and no file', async () => {
    const photo = await file(forno)
    await post(forno, soon(), [photo])
    const revoked = await newLink()
    await env.call(
      'DELETE',
      `/api/v1/orgs/${org.slug}/workspaces/${forno}/share-links/${revoked.id}`,
      undefined,
      { cookie },
    )
    const expired = await newLink()
    await env.admin.pool.query(
      `update share_links set expires_at = now() - interval '1 minute' where id = $1`,
      [expired.id],
    )
    const archivedWs = await seed(env.tdb.runtimeUrl, async (s) => {
      const w = await s.workspace(org.id, { name: 'Vecchio cliente' })
      await s.workspaceMember(org.id, w, manager.userId, 'manager')
      return w
    })
    const ofArchived = await newLink({}, archivedWs)
    await env.admin.pool.query('update workspaces set archived_at = now() where id = $1', [
      archivedWs,
    ])
    for (const link of [revoked, expired, ofArchived]) {
      await expectGone(link.path)
      await expectGone(`${link.path}/post/${randomUUID()}`)
      const f = await pub(`${link.path}/f/${photo}.jpg`)
      expect(f.status).toBe(404)
      expect(await f.text()).toBe('Not Found')
      const unlock = await pub(link.path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'password=qualcosa',
      })
      expect(unlock.status).toBe(404)
    }
    await expectGone(`/share/${'A'.repeat(32)}`)
  })

  test('a link of another agency opens none of this agency’s files', async () => {
    const photo = await file(forno)
    await post(forno, soon(), [photo])
    const other = await env.agency()
    const someone = await env.person(other.id, 'member')
    const otherWs = await seed(env.tdb.runtimeUrl, async (s) => {
      const w = await s.workspace(other.id)
      await s.workspaceMember(other.id, w, someone.userId, 'manager')
      return w
    })
    const otherCookie = await env.signIn(someone)
    const r = await env.call(
      'POST',
      `/api/v1/orgs/${other.slug}/workspaces/${otherWs}/share-links`,
      { label: 'Altro' },
      { cookie: otherCookie },
    )
    const path = new URL(((await r.json()) as { url: string }).url).pathname
    expect((await pub(path)).status).toBe(200)
    expect((await pub(`${path}/f/${photo}.jpg`)).status).toBe(404)
    expect(await (await pub(path)).text()).not.toContain('Forno Luce')
  })
})

describe('a link with a password', () => {
  const form = (path: string, password: string, address = '203.0.113.10') =>
    pub(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-forwarded-for': address,
      },
      body: new URLSearchParams({ password }).toString(),
    })

  test('asks for it before the calendar, a post or a file; the right one opens for 12 hours', async () => {
    const photo = await file(forno)
    const shown = await post(forno, soon(), [photo])
    const link = await newLink({ password: 'pane caldo del forno' })
    const asked = await pub(link.path)
    expect(asked.status).toBe(200)
    const page = await asked.text()
    expect(page).toContain('Questo calendario è protetto')
    expect(page).not.toContain('Forno Luce')
    expect((await pub(`${link.path}/f/${photo}.jpg`)).status).toBe(404)
    expect((await pub(`${link.path}/post/${shown}`)).headers.get('location')).toBe(link.path)

    const wrong = await form(link.path, 'pane freddo di ieri')
    expect(wrong.status).toBe(401)
    expect(await wrong.text()).toContain('La password non è giusta.')
    expect(wrong.headers.getSetCookie()).toEqual([])

    const right = await form(link.path, 'pane caldo del forno')
    expect(right.status).toBe(303)
    expect(right.headers.get('location')).toBe(link.path)
    const [set] = right.headers.getSetCookie()
    expect(set).toMatch(
      new RegExp(
        `^fw_share=[^;]+; Path=${link.path}; Max-Age=43200; HttpOnly; SameSite=Lax; Secure$`,
      ),
    )
    const pass = (set ?? '').split(';')[0] ?? ''
    const opened = await pub(link.path, { headers: { cookie: pass } })
    expect(await opened.text()).toContain('Forno Luce')
    expect((await pub(`${link.path}/f/${photo}.jpg`, { headers: { cookie: pass } })).status).toBe(
      200,
    )

    // a new password closes the browsers that knew the old one
    expect((await patchLink(link.id, { password: 'pane nuovo del forno' })).status).toBe(200)
    expect(await (await pub(link.path, { headers: { cookie: pass } })).text()).toContain(
      'Questo calendario è protetto',
    )
    // the cookie of one link opens no other
    const second = await newLink({ password: 'pane caldo del forno' })
    expect(await (await pub(second.path, { headers: { cookie: pass } })).text()).toContain(
      'Questo calendario è protetto',
    )
  })

  test('10 attempts in 15 minutes, then it waits, even with the right one', async () => {
    const link = await newLink({ password: 'pane caldo del forno' })
    for (let i = 0; i < 10; i += 1) {
      const r = await form(link.path, `sbagliata-${String(i)}`, `198.51.100.${String(i)}`)
      expect(r.status, String(i)).toBe(401)
    }
    const limited = await form(link.path, 'pane caldo del forno', '198.51.100.99')
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await limited.text()).toContain('Troppi tentativi')
    expect(limited.headers.getSetCookie()).toEqual([])
  })

  test('a form that is not one is refused', async () => {
    const link = await newLink({ password: 'pane caldo del forno' })
    const json = await pub(link.path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"password":"pane caldo del forno"}',
    })
    expect(json.status).toBe(400)
    const long = await form(link.path, 'x'.repeat(5000))
    expect(long.status).toBe(400)
  })
})

// The statistics in the link (plan 12b, scelta 2): only with the client's switch on, only the
// accounts chosen for the link, never the report's note; the thumbnails of the best posts under
// the token, checked at every request like the files.
describe('the statistics in the link', () => {
  let ig: string, other: string, inGino: string
  let shown: string, hidden: string, ofGino: string
  const NOTE = 'Commento interno da non mostrare'
  // an address of its own: its 404s do not count against the other tests' limits
  const own = (path: string) => pub(path, { headers: { 'x-forwarded-for': '203.0.113.77' } })

  async function stats(accountId: string) {
    const id = randomUUID()
    const key = `org/${org.id}/insights/${accountId}/${id}.webp`
    await createLocalDiskStorage({ root: env.web.mediaRoot }).put(key, BYTES, {
      contentType: 'image/webp',
    })
    await env.admin.pool.query(
      `insert into post_stats (id, organization_id, social_account_id, external_media_id,
                               media_type, published_at, permalink, thumbnail_key, metrics,
                               fetched_at)
       values ($1, $2, $3, $4, 'reel', now() - interval '3 days',
               'https://www.instagram.com/reel/forno/', $5, '{"views":500,"total_interactions":40}',
               now() - interval '1 hour')`,
      [id, org.id, accountId, `1790${id.slice(0, 8)}`, key],
    )
    return id
  }

  const settings = (body: Record<string, unknown>, path: 'link' | 'settings' = 'link') =>
    env.call('PUT', `/api/v1/orgs/${org.slug}/workspaces/${forno}/insights/${path}`, body, {
      cookie,
    })

  beforeAll(async () => {
    ;({ ig, other, inGino } = await seed(env.tdb.runtimeUrl, async (s) => ({
      ig: await s.account(org.id, { platform: 'instagram', workspaceIds: [forno] }),
      other: await s.account(org.id, { platform: 'instagram', workspaceIds: [forno] }),
      inGino: await s.account(org.id, { platform: 'instagram', workspaceIds: [gino] }),
    })))
    await env.admin.pool.query(
      `update social_accounts set name = 'Profilo del link' where id = $1`,
      [ig],
    )
    await env.admin.pool.query(
      `update social_accounts set name = 'Profilo escluso' where id = $1`,
      [other],
    )
    for (const id of [ig, other])
      await env.admin.pool.query(
        `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                             last_status)
         values ($1, $2, now(), 'ok')`,
        [org.id, id],
      )
    shown = await stats(ig)
    hidden = await stats(other)
    ofGino = await stats(inGino)
    const note = await settings(
      { accounts: [ig, other], sections: ['numbers'], note: NOTE },
      'settings',
    )
    expect(note.status, await note.text()).toBe(200)
  })

  test('off by default: no numbers, no thumbnail', async () => {
    const link = await newLink()
    const page = await (await own(link.path)).text()
    expect(page).not.toContain('Statistiche')
    expect((await own(`${link.path}/insights/${shown}.webp`)).status).toBe(404)
  })

  test('on: the accounts and sections chosen, never the note; only their thumbnails', async () => {
    const on = await settings({ enabled: true, accounts: [ig], sections: ['numbers', 'best'] })
    expect(on.status, await on.text()).toBe(200)
    const link = await newLink()
    const r = await own(link.path)
    const page = await r.text()
    expect(page).toContain('<h2 id="stats-h">Statistiche</h2>')
    expect(page).toContain('Profilo del link')
    // the report's choices (both profiles, the note) do not change the link
    expect(page).not.toContain('Profilo escluso')
    expect(page).not.toContain(NOTE)
    const month = await (await own(`${link.path}?statistiche=mese`)).text()
    expect(month).toContain('confronto con il mese prima')
    expect(month).not.toContain('Profilo escluso')
    expect(page).toContain(`${link.path}/insights/${shown}.webp`)
    const thumb = await own(`${link.path}/insights/${shown}.webp`)
    expect(thumb.status).toBe(200)
    expect(thumb.headers.get('content-type')).toBe('image/webp')
    for (const id of [hidden, ofGino, 'nonsense']) {
      const no = await own(`${link.path}/insights/${id}.webp`)
      expect(no.status, id).toBe(404)
    }
    // a revoked link closes them at once
    await env.call(
      'DELETE',
      `/api/v1/orgs/${org.slug}/workspaces/${forno}/share-links/${link.id}`,
      undefined,
      { cookie },
    )
    expect((await own(`${link.path}/insights/${shown}.webp`)).status).toBe(404)
  })

  test('turned off again, and with the module off, nothing shows', async () => {
    const link = await newLink()
    expect((await settings({ enabled: false, accounts: [ig], sections: ['numbers'] })).status).toBe(
      200,
    )
    expect(await (await own(link.path)).text()).not.toContain('Statistiche')
    await settings({ enabled: true, accounts: [ig], sections: ['numbers', 'best'] })
    await env.admin.pool.query(
      `update organizations set settings = settings || '{"modules":{"insights":false}}' where id = $1`,
      [org.id],
    )
    try {
      expect(await (await own(link.path)).text()).not.toContain('Statistiche')
      expect((await own(`${link.path}/insights/${shown}.webp`)).status).toBe(404)
    } finally {
      await env.admin.pool.query(
        `update organizations set settings = settings - 'modules' where id = $1`,
        [org.id],
      )
    }
  })
})

describe('a suspended agency', () => {
  test('answers the same page as a revoked link', async () => {
    const link = await newLink()
    expect((await pub(link.path)).status).toBe(200)
    await withScope(env.tdb.runtimeUrl, { kind: 'system' }, (c) =>
      c.query(`update organizations set status = 'suspended' where id = $1`, [org.id]),
    )
    const r = await pub(link.path)
    expect(r.status).toBe(404)
    expect(await r.text()).toContain('Questo link non è più attivo')
  })
})
