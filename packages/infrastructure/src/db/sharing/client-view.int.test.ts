import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { getClientView, type ClientView, type UnitOfWork } from '@app/application'
import type { ShareLinkState } from '@app/domain'
import { createDb, type DbHandle } from '../client.js'
import { createUnitOfWork } from '../unit-of-work.js'
import { createLogger } from '../../logging/logger.js'
import { uuidV7Generator } from '../../system/id-generator.js'
import { seed, startTestDatabase, type TestDatabase } from '../../testing/index.js'

// The client's view of its link (plan 10 Task 5) on a real database: only the posts from
// «scheduled» on of that client, in the agency's days across the changes of the clocks, the
// plan's contents «In preparazione» until their post is scheduled, the months of Scelta 5 and
// the logo of the first profile.

let tdb: TestDatabase
let handle: DbHandle
let admin: pg.Client
let uow: UnitOfWork
let org: string, owner: string, forno: string, gino: string, ig: string, fb: string

async function post(
  workspaceId: string,
  when: string,
  opts: {
    status?: string
    trashed?: boolean
    targets?: { status: string; permalink?: string }[]
  } = {},
) {
  const id = randomUUID()
  await admin.query(
    `insert into posts (id, organization_id, workspace_id, type, caption, status, scheduled_at,
                        trashed_at, options, created_by, updated_by)
     values ($1, $2, $3, 'photo', 'Il pane', $4, $5, $6, '{"shareToFeed":true,"choices":[]}',
             $7, $7)`,
    [
      id,
      org,
      workspaceId,
      opts.status ?? 'scheduled',
      when,
      opts.trashed ? new Date() : null,
      owner,
    ],
  )
  for (const [i, t] of (opts.targets ?? []).entries())
    await admin.query(
      `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status,
                                 permalink)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), org, workspaceId, id, i === 0 ? ig : fb, t.status, t.permalink ?? null],
    )
  return id
}

async function planItem(localDate: string, postId: string | null = null) {
  const id = randomUUID()
  await admin.query(
    `insert into plan_items (id, organization_id, workspace_id, local_date, local_time, type,
                             title, note, post_id, created_by, updated_by)
     values ($1, $2, $3, $4, '12:30', 'reel', 'Reel del forno', 'Nota per chi prepara', $5, $6, $6)`,
    [id, org, forno, localDate, postId, owner],
  )
  return id
}

async function link(
  options: Record<string, unknown> = {},
  workspaceId = forno,
): Promise<{ organizationId: string; workspaceId: string; linkId: string; state: ShareLinkState }> {
  const id = randomUUID()
  await admin.query(
    `insert into share_links (id, organization_id, workspace_id, token_hash, label, created_by,
                              options)
     values ($1, $2, $3, sha256(convert_to($6, 'UTF8')), 'Per Marco', $4, $5)`,
    [id, org, workspaceId, owner, JSON.stringify(options), id],
  )
  return { organizationId: org, workspaceId, linkId: id, state: 'active' }
}

const viewAt = async (at: string, l: Awaited<ReturnType<typeof link>>) =>
  getClientView({ uow, clock: { now: () => new Date(at) } }, l)

const postIds = (view: ClientView | null) =>
  (view?.months ?? []).flatMap((m) => m.posts.map((p) => p.id))

beforeAll(async () => {
  tdb = await startTestDatabase()
  handle = createDb(tdb.runtimeUrl, { max: 3, applicationName: 'client-view-test' })
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  uow = createUnitOfWork({
    db: handle.db,
    ids: uuidV7Generator,
    logger: createLogger({ service: 'web', level: 'error' }),
  })
  await seed(tdb.runtimeUrl, async (s) => {
    org = await s.organization()
    owner = await s.user()
    await s.member(org, owner, 'owner')
    forno = await s.workspace(org, { name: 'Forno Luce' })
    gino = await s.workspace(org, { name: 'Pizzeria Da Gino' })
    fb = await s.account(org, { platform: 'facebook', workspaceIds: [forno] })
    ig = await s.account(org, { platform: 'instagram', workspaceIds: [forno] })
  })
  await admin.query('update social_accounts set avatar_key = $2 where id = $1', [
    ig,
    `org/${org}/avatars/ig`,
  ])
}, 120_000)

afterAll(async () => {
  await admin.end()
  await handle.close()
  await tdb.stop()
})

describe('the posts of the link', () => {
  test('only the client’s, from «scheduled» on, with the client’s states and links', async () => {
    const ahead = await post(forno, '2026-10-20T10:00:00Z', { targets: [{ status: 'scheduled' }] })
    const out = await post(forno, '2026-10-05T10:00:00Z', {
      status: 'published',
      targets: [{ status: 'confirmed', permalink: 'https://www.instagram.com/p/abc/' }],
    })
    const failed = await post(forno, '2026-10-10T08:00:00Z', {
      status: 'failed',
      targets: [{ status: 'failed' }],
    })
    // a day after its time a post not out leaves the link (revisione di fine tappa, punto 8)
    const stale = await post(forno, '2026-10-06T10:00:00Z', {
      status: 'failed',
      targets: [{ status: 'failed' }],
    })
    const hidden = [
      stale,
      await post(forno, '2026-10-21T10:00:00Z', { status: 'draft' }),
      await post(forno, '2026-10-22T10:00:00Z', { status: 'paused' }),
      await post(forno, '2026-10-23T10:00:00Z', { status: 'cancelled' }),
      await post(forno, '2026-10-24T10:00:00Z', { status: 'draft', trashed: true }),
      await post(gino, '2026-10-20T10:00:00Z'),
    ]
    const view = await viewAt('2026-10-10T10:00:00Z', await link())
    const posts = view?.months.flatMap((m) => m.posts) ?? []
    expect(posts.find((p) => p.id === ahead)).toMatchObject({
      state: 'scheduled',
      localDate: '2026-10-20',
      localTime: '12:00',
      caption: 'Il pane',
      platforms: ['instagram'],
      // no username in the seed: the account's name
      accounts: [{ platform: 'instagram', name: 'Forno' }],
      links: [],
    })
    expect(posts.find((p) => p.id === out)).toMatchObject({
      state: 'published',
      links: [{ platform: 'instagram', url: 'https://www.instagram.com/p/abc/' }],
    })
    // a failure is «In uscita», never an error
    expect(posts.find((p) => p.id === failed)?.state).toBe('going_out')
    for (const id of hidden) expect(postIds(view)).not.toContain(id)
    expect(view).toMatchObject({
      clientName: 'Forno Luce',
      logos: { agency: false, client: true },
      // no colour chosen: Feedway's orange with charcoal text
      brand: { background: '#ff762e', text: '#242321' },
      timeZone: 'Europe/Rome',
      today: '2026-10-10',
    })
  })

  test('a post at 02:30 on the nights the clocks change is on its own day', async () => {
    // 25/10/2026: 02:30 happens twice, the first one is taken (CEST)
    const back = await post(gino, '2026-10-25T00:30:00Z')
    // 28/03/2027: 02:30 does not exist, the post moved on to 03:30 (CEST)
    const forward = await post(gino, '2027-03-28T01:30:00Z')
    const day = async (at: string, id: string) =>
      (await viewAt(at, await link({}, gino)))?.months
        .flatMap((m) => m.posts)
        .find((p) => p.id === id)
    expect(await day('2026-10-24T22:30:00Z', back)).toMatchObject({
      localDate: '2026-10-25',
      localTime: '02:30',
    })
    expect(await day('2027-03-27T22:30:00Z', forward)).toMatchObject({
      localDate: '2027-03-28',
      localTime: '03:30',
    })
  })
})

describe('the months', () => {
  test('the current one always, the later ones up to the last with something in it', async () => {
    const l = await link({}, gino)
    // gino has posts only in October and March (test above)
    expect((await viewAt('2026-11-15T10:00:00Z', l))?.months.map((m) => m.month)).toEqual([
      '2026-11',
    ])
    await post(gino, '2027-01-10T10:00:00Z')
    expect((await viewAt('2026-11-15T10:00:00Z', l))?.months.map((m) => m.month)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
    ])
  })

  test('«solo i prossimi N giorni» leaves out what comes after', async () => {
    const inside = await post(gino, '2026-12-10T10:00:00Z')
    const late = await post(gino, '2026-12-20T10:00:00Z')
    const view = await viewAt('2026-11-15T10:00:00Z', await link({ nextDays: 30 }, gino))
    expect(view?.months.map((m) => [m.month, m.to])).toEqual([
      ['2026-11', '2026-11-30'],
      ['2026-12', '2026-12-14'],
    ])
    expect(postIds(view)).toContain(inside)
    expect(postIds(view)).not.toContain(late)
  })
})

describe('the plan in the link', () => {
  test('«In preparazione» until its post is scheduled; never the note', async () => {
    const draft = await post(forno, '2026-12-03T10:00:00Z', { status: 'draft' })
    const scheduled = await post(forno, '2026-12-04T10:00:00Z')
    const toPrepare = await planItem('2026-12-02')
    const withDraft = await planItem('2026-12-03', draft)
    const done = await planItem('2026-12-04', scheduled)
    const view = await viewAt('2026-12-01T10:00:00Z', await link())
    const plan = view?.months.flatMap((m) => m.plan) ?? []
    expect(plan.map((i) => i.id).sort()).toEqual([toPrepare, withDraft].sort())
    expect(plan.find((i) => i.id === toPrepare)).toEqual({
      id: toPrepare,
      localDate: '2026-12-02',
      localTime: '12:30',
      type: 'reel',
      title: 'Reel del forno',
    })
    expect(JSON.stringify(view)).not.toContain('Nota per chi prepara')
    expect(plan.map((i) => i.id)).not.toContain(done)
  })

  test('nothing of the plan with the option off or the module off', async () => {
    await planItem('2026-12-05')
    const planOf = async (l: Awaited<ReturnType<typeof link>>) =>
      (await viewAt('2026-12-01T10:00:00Z', l))?.months.flatMap((m) => m.plan) ?? []
    expect(await planOf(await link({ plan: false }))).toEqual([])
    const on = await link()
    expect((await planOf(on)).length).toBeGreaterThan(0)
    await admin.query(
      `update organizations set settings = jsonb_set(settings, '{modules}', '{"plan": false}')
        where id = $1`,
      [org],
    )
    try {
      expect(await planOf(on)).toEqual([])
    } finally {
      await admin.query(`update organizations set settings = settings - 'modules' where id = $1`, [
        org,
      ])
    }
  })
})

test('a link revoked since its token was read gives no view', async () => {
  const l = await link()
  await admin.query('update share_links set revoked_at = now() where id = $1', [l.linkId])
  expect(await viewAt('2026-12-01T10:00:00Z', l)).toBeNull()
  expect(await viewAt('2026-12-01T10:00:00Z', { ...l, state: 'expired' })).toBeNull()
})
