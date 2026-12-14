import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { uploadCommand } from '@app/application'
import { imageFixture, seed, withScope } from '@app/infrastructure/testing'
import { startApiEnv } from './identity-env.js'
import type { ApiEnv, Person } from './identity-env.js'

// The upload links on the public entry (plan 10 Task M5, spec agenti e MCP §6.3, §8): the page
// and the `PUT` of its files only under the token of an open link, as the person who asked it is
// now; the same «non più attivo» for every link that is not; a declared `PUT` once, with its
// declared bytes; the type from the bytes; nothing of a refused file kept.

const PUBLIC = 'https://pubblico.example.test'
const MINUTE = 60_000

let env: ApiEnv
let org: { id: string; slug: string }
let manager: Person
let forno: string, archived: string
let png: Buffer

const pub = (path: string, init: RequestInit = {}) =>
  fetch(env.web.publicUrl(path), { redirect: 'manual', ...init })

interface LinkOpts {
  kind?: 'page' | 'put'
  workspaceId?: string
  maxFiles?: number
  expiresInMs?: number
  declared?: { name: string; type: string; sizeBytes: number } | null
  folderId?: string | null
  connectionId?: string | null
  createdBy?: string
  orgId?: string
}

/** A link as the use case makes it: only the token's SHA-256 is stored. */
async function link(opts: LinkOpts = {}) {
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  const kind = opts.kind ?? 'page'
  await env.admin.pool.query(
    `insert into upload_links (id, organization_id, workspace_id, folder_id, created_by,
                               connection_id, client_name, kind, token_hash, max_files, declared,
                               expires_at)
     values ($1, $2, $3, $4, $5, $6, 'Claude', $7, $8, $9, $10, $11)`,
    [
      id,
      opts.orgId ?? org.id,
      opts.workspaceId ?? forno,
      opts.folderId ?? null,
      opts.createdBy ?? manager.userId,
      opts.connectionId ?? null,
      kind,
      createHash('sha256').update(token, 'utf8').digest(),
      opts.maxFiles ?? (kind === 'page' ? 20 : 1),
      opts.declared ? JSON.stringify(opts.declared) : null,
      new Date(Date.now() + (opts.expiresInMs ?? 30 * MINUTE)),
    ],
  )
  return { id, token, page: `/carica/${token}`, file: `/carica/${token}/file` }
}

const put = (path: string, body: Buffer, headers: Record<string, string> = {}) =>
  pub(path, { method: 'PUT', body: new Uint8Array(body), headers })

async function rowOf(linkId: string) {
  const { rows } = await env.admin.pool.query<{
    media_ids: string[]
    failures: { code: string; name: string }[]
    used_at: Date | null
  }>('select media_ids, failures, used_at from upload_links where id = $1', [linkId])
  const row = rows[0]
  if (!row) throw new Error('no link')
  return row
}

async function mediaOf(id: string) {
  const { rows } = await env.admin.pool.query<{
    organization_id: string
    workspace_id: string
    uploaded_by: string
    status: string
    mime: string
    size_bytes: string
    original_name: string
    folder_id: string | null
  }>(
    `select m.*, i.folder_id from media m
       left join library_items i on i.organization_id = m.organization_id and i.media_id = m.id
      where m.id = $1`,
    [id],
  )
  return rows[0]
}

beforeAll(async () => {
  env = await startApiEnv('upload-links', { publicUrl: PUBLIC })
  org = await env.agency()
  manager = await env.person(org.id, 'member')
  ;({ forno, archived } = await seed(env.tdb.runtimeUrl, async (s) => {
    const f = await s.workspace(org.id, { name: 'Forno <Luce>' })
    const a = await s.workspace(org.id, { name: 'Archiviato' })
    for (const ws of [f, a]) await s.workspaceMember(org.id, ws, manager.userId, 'manager')
    return { forno: f, archived: a }
  }))
  await env.admin.pool.query('update workspaces set archived_at = now() where id = $1', [archived])
  png = await imageFixture('photo.png')
}, 300_000)

afterAll(async () => {
  await env.stop()
})

describe('the page', () => {
  test('of an open link shows where the files go, escaped, with its own policy', async () => {
    const l = await link()
    const r = await pub(l.page)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    const csp = r.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("script-src 'sha256-")
    expect(csp).toContain("connect-src 'self'")
    expect(csp).not.toContain('unsafe')
    const page = await r.text()
    expect(page).toContain('Forno &lt;Luce&gt;')
    expect(page).toContain('Claude')
    expect(page).not.toContain(l.token.slice(0, 20) + '"')
  })

  test('answers the same «non più attivo» for unknown, expired, full and lost links', async () => {
    const expired = await link({ expiresInMs: -MINUTE })
    const put1 = await link({
      kind: 'put',
      declared: { name: 'a.png', type: 'image/png', sizeBytes: 10 },
    })
    const ofArchived = await link({ workspaceId: archived })
    const pages = [
      '/carica/sconosciuto',
      `/carica/${randomBytes(32).toString('base64url')}`,
      expired.page,
      put1.page,
      ofArchived.page,
    ]
    const bodies = new Set<string>()
    for (const path of pages) {
      const r = await pub(path)
      expect(r.status, path).toBe(404)
      bodies.add(await r.text())
    }
    expect(bodies.size).toBe(1)
    expect([...bodies][0]).toContain('non è più attivo')
  })

  test("the preview in a chat: Feedway's icon, then the agency's logo under the token (punto 12)", async () => {
    const l = await link()
    const og = async () =>
      /<meta property="og:image" content="([^"]+)">/.exec(await (await pub(l.page)).text())?.[1]
    // without a logo: Feedway's icon, the same for every link
    expect((await pub(`${l.page}/logo.webp`)).status).toBe(404)
    expect(await og()).toBe(`${PUBLIC}/share/_/feedway.png`)
    const icon = await pub('/share/_/feedway.png')
    expect(icon.status).toBe(200)
    expect(icon.headers.get('content-type')).toBe('image/png')

    // the owner sets the agency's logo
    const owner = await env.person(org.id, 'owner')
    await env.addPasskey(owner.userId)
    const cookie = await env.strongSignIn(owner)
    await env.reauth(cookie)
    const data = new FormData()
    data.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'logo.png')
    const staged = await env.call('POST', `/api/v1/orgs/${org.slug}/logo`, data, { cookie })
    expect(staged.status, await staged.clone().text()).toBe(200)
    const { stagingId } = (await staged.json()) as { stagingId: string }
    const confirmed = await env.call(
      'POST',
      `/api/v1/orgs/${org.slug}/logo/confirm`,
      { stagingId },
      { cookie },
    )
    expect(confirmed.status, await confirmed.clone().text()).toBe(200)

    expect(await og()).toBe(`${PUBLIC}${l.page}/logo.webp`)
    const logo = await pub(`${l.page}/logo.webp`)
    expect(logo.status).toBe(200)
    expect(logo.headers.get('content-type')).toBe('image/webp')
    expect(
      Buffer.from(await logo.arrayBuffer())
        .subarray(8, 12)
        .toString(),
    ).toBe('WEBP')
    expect((await pub(`${l.page}/logo.webp`, { method: 'POST' })).status).toBe(405)
    // another agency's link never reaches this logo: it shows its own, or Feedway's icon
    const other = await env.agency()
    const otherPerson = await env.person(other.id, 'member')
    const otherClient = await seed(env.tdb.runtimeUrl, async (s) => {
      const ws = await s.workspace(other.id, { name: 'Altro forno' })
      await s.workspaceMember(other.id, ws, otherPerson.userId, 'manager')
      return ws
    })
    const theirs = await link({
      workspaceId: otherClient,
      createdBy: otherPerson.userId,
      orgId: other.id,
    })
    expect((await pub(`${theirs.page}/logo.webp`)).status).toBe(404)
    expect(
      /<meta property="og:image" content="([^"]+)">/.exec(
        await (await pub(theirs.page)).text(),
      )?.[1],
    ).toBe(`${PUBLIC}/share/_/feedway.png`)
    // a link that is not open shows nothing, logo included
    const expired = await link({ expiresInMs: -MINUTE })
    expect((await pub(`${expired.page}/logo.webp`)).status).toBe(404)
    expect((await pub(`/carica/${randomBytes(32).toString('base64url')}/logo.webp`)).status).toBe(
      404,
    )
  })
})

describe('a file sent from the page', () => {
  test('enters the client’s library as the person’s, in the link’s folder', async () => {
    const folderId = randomUUID()
    await env.admin.pool.query(
      `insert into library_folders (id, organization_id, workspace_id, name)
       values ($1, $2, $3, 'Dicembre')`,
      [folderId, org.id, forno],
    )
    const l = await link({ folderId })
    const r = await put(l.file, png, { 'x-file-name': encodeURIComponent('forno è.png') })
    const body = (await r.json()) as { mediaId: string; received: number; name: string }
    expect(r.status, JSON.stringify(body)).toBe(201)
    expect(body).toMatchObject({ received: 1, name: 'forno è.png' })
    expect(await mediaOf(body.mediaId)).toMatchObject({
      organization_id: org.id,
      workspace_id: forno,
      uploaded_by: manager.userId,
      status: 'processing',
      mime: 'image/png',
      original_name: 'forno è.png',
      folder_id: folderId,
    })
    expect((await rowOf(l.id)).media_ids).toEqual([body.mediaId])
    // the page now says what arrived
    expect(await (await pub(l.page)).text()).toContain('data-received="1"')
  })

  test('that is no photo or video is refused by its bytes, whatever its name', async () => {
    const l = await link()
    const r = await put(l.file, Buffer.from('<html><script>alert(1)</script></html>'), {
      'x-file-name': 'foto.jpg',
    })
    expect(r.status).toBe(415)
    expect(await r.json()).toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' })
    const row = await rowOf(l.id)
    expect(row.media_ids).toEqual([])
    expect(row.failures).toEqual([expect.objectContaining({ code: 'UNSUPPORTED_FILE_TYPE' })])
    const { rows } = await env.admin.pool.query(
      `select 1 from media where organization_id = $1 and original_name = 'foto.jpg'`,
      [org.id],
    )
    expect(rows).toHaveLength(0)
  })

  test('past the link’s files is refused, never kept', async () => {
    const l = await link({ maxFiles: 1 })
    expect((await put(l.file, png)).status).toBe(201)
    const r = await put(l.file, png)
    expect(r.status).toBe(404)
    expect((await rowOf(l.id)).media_ids).toHaveLength(1)
  })

  test('one at a time per link: a second file while one arrives waits its turn', async () => {
    const l = await link()
    const { promise: done, resolve: finish } = Promise.withResolvers<undefined>()
    const slow = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(png.subarray(0, 100))
        await done
        controller.enqueue(png.subarray(100))
        controller.close()
      },
    })
    const first = pub(l.file, {
      method: 'PUT',
      body: slow,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' })
    // the first is on its way when the second comes
    await new Promise((resolve) => setTimeout(resolve, 300))
    const second = await put(l.file, png)
    expect(second.status).toBe(429)
    expect(await second.json()).toMatchObject({ code: 'RATE_LIMITED' })
    finish(undefined)
    expect((await first).status).toBe(201)
    expect((await put(l.file, png)).status).toBe(201)
    expect((await rowOf(l.id)).media_ids).toHaveLength(2)
  })

  test('stops with the person: disabled, the link is gone', async () => {
    const other = await env.person(org.id, 'member')
    await seed(env.tdb.runtimeUrl, (s) => s.workspaceMember(org.id, forno, other.userId, 'manager'))
    const l = await link({ createdBy: other.userId })
    expect((await pub(l.page)).status).toBe(200)
    await env.admin.pool.query(
      `update organization_members set status = 'disabled' where organization_id = $1 and user_id = $2`,
      [org.id, other.userId],
    )
    expect((await pub(l.page)).status).toBe(404)
    expect((await put(l.file, png)).status).toBe(404)
    expect((await rowOf(l.id)).media_ids).toEqual([])
  })

  test('stops with the agent’s connection', async () => {
    const connectionId = randomUUID()
    await env.admin.pool.query(
      `insert into agent_connections (id, organization_id, user_id, client_id, client_name,
                                      client_host, scopes, revoked_at, revoked_reason)
       values ($1, $2, $3, 'client-x', 'Claude', 'claude.ai', '{read,drafts}', now(), 'user')`,
      [connectionId, org.id, manager.userId],
    )
    const l = await link({ connectionId })
    expect((await pub(l.page)).status).toBe(404)
    expect((await put(l.file, png)).status).toBe(404)
  })
})

describe('a declared PUT', () => {
  const declared = () => ({ name: 'dal-disco.png', type: 'image/png', sizeBytes: png.length })

  test('takes the declared file once, with the declared name', async () => {
    const l = await link({ kind: 'put', declared: declared() })
    const r = await put(l.file, png, { 'x-file-name': 'altro-nome.png' })
    const body = (await r.json()) as { mediaId: string }
    expect(r.status, JSON.stringify(body)).toBe(201)
    expect(await mediaOf(body.mediaId)).toMatchObject({ original_name: 'dal-disco.png' })
    // single-use
    expect((await put(l.file, png)).status).toBe(404)
  })

  test('with other bytes than declared is refused, and the link is used', async () => {
    const l = await link({ kind: 'put', declared: { ...declared(), sizeBytes: png.length + 1 } })
    const r = await put(l.file, png)
    expect(r.status).toBe(422)
    const row = await rowOf(l.id)
    expect(row.used_at).not.toBeNull()
    expect(row.media_ids).toEqual([])
    expect((await put(l.file, png)).status).toBe(404)
  })

  test('only PUT on the file, nothing else under /carica', async () => {
    const l = await link({ kind: 'put', declared: declared() })
    expect((await pub(l.file)).status).toBe(405)
    expect((await pub(l.file, { method: 'POST', body: new Uint8Array(png) })).status).toBe(405)
    expect((await pub(`${l.page}/altro`)).status).toBe(404)
    expect((await rowOf(l.id)).used_at).toBeNull()
  })
})

// ADR 029: Cloudflare refuses a request above 100 MB, a video may be 300: a file in pieces
describe('a file in pieces', () => {
  const piece = (path: string, body: Buffer, start: number, total: number, name = 'pezzi.png') =>
    put(path, body, {
      'content-range': `bytes ${String(start)}-${String(start + body.length - 1)}/${String(total)}`,
      'x-file-name': encodeURIComponent(name),
    })
  const thirds = (b: Buffer) => {
    const a = Math.floor(b.length / 3)
    return [b.subarray(0, a), b.subarray(a, 2 * a), b.subarray(2 * a)]
  }

  test('arrives whole in the library, the pieces in order', async () => {
    const l = await link()
    const [one, two, three] = thirds(png) as [Buffer, Buffer, Buffer]
    const first = await piece(l.file, one, 0, png.length)
    expect(first.status).toBe(202)
    expect(await first.json()).toEqual({ received: one.length })
    expect((await piece(l.file, two, one.length, png.length)).status).toBe(202)
    // nothing in the library before the last piece
    expect((await rowOf(l.id)).media_ids).toEqual([])
    const last = await piece(l.file, three, one.length + two.length, png.length)
    const body = (await last.json()) as { mediaId: string; received: number }
    expect(last.status, JSON.stringify(body)).toBe(201)
    expect(await mediaOf(body.mediaId)).toMatchObject({
      mime: 'image/png',
      size_bytes: String(png.length),
      original_name: 'pezzi.png',
    })
    expect((await rowOf(l.id)).media_ids).toEqual([body.mediaId])
  })

  test('a piece out of order is refused with where to start again', async () => {
    const l = await link()
    const [one, two, three] = thirds(png) as [Buffer, Buffer, Buffer]
    expect((await piece(l.file, one, 0, png.length)).status).toBe(202)
    const skipped = await piece(l.file, three, one.length + two.length, png.length)
    expect(skipped.status).toBe(409)
    expect(await skipped.json()).toMatchObject({ code: 'CONFLICT', received: one.length })
    // the same piece twice: the second is out of order too, the file is not doubled
    expect((await piece(l.file, one, 0, png.length)).status).toBe(202)
    expect((await piece(l.file, two, one.length, png.length)).status).toBe(202)
    const last = await piece(l.file, three, one.length + two.length, png.length)
    expect(last.status).toBe(201)
    // a later piece of a file nobody started
    const other = await link()
    const lost = await piece(other.file, two, one.length, png.length)
    expect(lost.status).toBe(409)
    expect(await lost.json()).toMatchObject({ received: 0 })
  })

  test('a link that would not take the file refuses its first piece', async () => {
    const expired = await link({ expiresInMs: -MINUTE })
    const r = await piece(expired.file, png.subarray(0, 100), 0, png.length)
    expect(r.status).toBe(404)
    const declared = await link({
      kind: 'put',
      declared: { name: 'dal-disco.png', type: 'image/png', sizeBytes: png.length },
    })
    const other = await piece(declared.file, png.subarray(0, 100), 0, png.length + 1)
    expect(other.status).toBe(422)
    // the declared size in pieces passes, with the declared name, once
    const [one, rest] = [png.subarray(0, 100), png.subarray(100)]
    expect((await piece(declared.file, one, 0, png.length)).status).toBe(202)
    const done = await piece(declared.file, rest, 100, png.length)
    const body = (await done.json()) as { mediaId: string }
    expect(done.status).toBe(201)
    expect(await mediaOf(body.mediaId)).toMatchObject({ original_name: 'dal-disco.png' })
    expect((await piece(declared.file, one, 0, png.length)).status).toBe(404)
  })

  test('a client archived or an agency without space refuses the first piece, not the last (review 0.20.0)', async () => {
    const closed = await link({ workspaceId: archived })
    expect((await piece(closed.file, png.subarray(0, 100), 0, png.length)).status).toBe(404)
    const full = await link()
    const limits = (json: string) =>
      withScope(env.tdb.runtimeUrl, { kind: 'system' }, (c) =>
        c.query(`update organizations set limits = $2::jsonb where id = $1`, [org.id, json]),
      )
    await limits('{"storage_bytes": 10}')
    try {
      const r = await piece(full.file, png.subarray(0, 100), 0, png.length)
      expect(r.status).toBe(409)
      expect(await r.json()).toMatchObject({ code: 'LIMIT_REACHED' })
    } finally {
      await limits('{}')
    }
    // with space again the same link takes the file
    expect((await piece(full.file, png.subarray(0, 100), 0, png.length)).status).toBe(202)
  })

  test('a range that says nothing usable, or too much, is refused before any byte lands', async () => {
    const l = await link()
    for (const range of [
      'bytes 0-9/5',
      'bytes 5-1/10',
      'byte 0-9/10',
      `bytes 0-${String(70 * 2 ** 20)}/${String(80 * 2 ** 20)}`,
    ]) {
      const r = await put(l.file, png.subarray(0, 10), { 'content-range': range })
      expect(r.status, range).toBe(400)
    }
    const huge = await piece(l.file, png.subarray(0, 10), 0, 400_000_000)
    expect(huge.status).toBe(413)
    // a body shorter than its range
    const short = await put(l.file, png.subarray(0, 10), { 'content-range': 'bytes 0-19/100' })
    expect(short.status).toBe(400)
    expect((await rowOf(l.id)).media_ids).toEqual([])
  })

  test('a video above 100 MB arrives in pieces under 100 MB each', async () => {
    const l = await link()
    // an MP4 by its first bytes, padded: the library takes it, the conversion comes later
    const head = Buffer.from([
      0,
      0,
      0,
      24,
      ...Buffer.from('ftypisom'),
      0,
      0,
      2,
      0,
      ...Buffer.from('isommp42'),
    ])
    const video = Buffer.concat([head, Buffer.alloc(101_000_000 - head.length)])
    const size = 16 * 2 ** 20
    let answer: Response | null = null
    for (let start = 0; start < video.length; start += size) {
      const body = video.subarray(start, Math.min(start + size, video.length))
      expect(body.length).toBeLessThan(100_000_000)
      answer = await piece(l.file, body, start, video.length, 'grande.mp4')
      if (start + size < video.length) expect(answer.status).toBe(202)
    }
    const body = (await answer?.json()) as { mediaId: string }
    expect(answer?.status, JSON.stringify(body)).toBe(201)
    expect(await mediaOf(body.mediaId)).toMatchObject({
      mime: 'video/mp4',
      size_bytes: String(video.length),
    })
  }, 120_000)
})

test('the command an agent gets for a file above 90 MB sends it in pieces and it arrives', async () => {
  const head = Buffer.from([
    0,
    0,
    0,
    24,
    ...Buffer.from('ftypisom'),
    0,
    0,
    2,
    0,
    ...Buffer.from('isommp42'),
  ])
  const video = Buffer.concat([head, Buffer.alloc(95_000_000 - head.length, 7)])
  const dir = mkdtempSync(join(tmpdir(), 'pezzi-'))
  const path = join(dir, 'reel girato.mp4')
  writeFileSync(path, video)
  const l = await link({
    kind: 'put',
    declared: { name: 'reel.mp4', type: 'video/mp4', sizeBytes: video.length },
  })
  const command = uploadCommand(env.web.publicUrl(l.file), video.length).replace(
    '<file>',
    `'${path}'`,
  )
  const out = execFileSync('sh', ['-c', command], { encoding: 'utf8' })
  rmSync(dir, { recursive: true, force: true })
  const answers = out.trim().split('\n')
  expect(answers).toHaveLength(Math.ceil(video.length / (16 * 2 ** 20)))
  const last = JSON.parse(answers.at(-1) ?? '{}') as { mediaId: string }
  expect(await mediaOf(last.mediaId)).toMatchObject({
    original_name: 'reel.mp4',
    size_bytes: String(video.length),
  })
}, 120_000)
