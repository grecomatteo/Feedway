import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  getClientPrint,
  getClientView,
  getPlanPrint,
  readShareFile,
  type UnitOfWork,
} from '@app/application'
import type { OrgActor } from '@app/domain'
import { createDb, type DbHandle } from '../client.js'
import { createUnitOfWork } from '../unit-of-work.js'
import { createLogger } from '../../logging/logger.js'
import { uuidV7Generator } from '../../system/id-generator.js'
import { seed, startTestDatabase, type TestDatabase } from '../../testing/index.js'

// «Stampa o salva PDF» from the panel (plan 10 Task 7) on a real database: the client's view
// with the person's rights (who manages the client's links prints its calendar, who sees the
// plan prints the plan), never the note; and a reel's cover photo in the view and under the
// token of its link.

let tdb: TestDatabase
let handle: DbHandle
let admin: pg.Client
let uow: UnitOfWork
let org: string, owner: string, editor: string, viewer: string, forno: string, gino: string
let fornoSlug: string, ginoSlug: string

const NOW = new Date('2026-12-10T10:00:00Z')
const clock = { now: () => NOW }
const actor = (userId: string, orgRole: OrgActor['orgRole'] = 'member'): OrgActor => ({
  organizationId: org,
  userId,
  platformRole: null,
  orgRole,
  memberships: new Map(),
})
const ALL = { caption: true, previews: true, published: true, plan: true }

async function post(workspaceId: string, when: string, type = 'photo') {
  const id = randomUUID()
  await admin.query(
    `insert into posts (id, organization_id, workspace_id, type, caption, status, scheduled_at,
                        options, created_by, updated_by)
     values ($1, $2, $3, $4, 'Il pane', 'scheduled', $5, '{"shareToFeed":true,"choices":[]}',
             $6, $6)`,
    [id, org, workspaceId, type, when, owner],
  )
  return id
}

async function planItem(workspaceId: string, localDate: string, postId: string | null = null) {
  await admin.query(
    `insert into plan_items (id, organization_id, workspace_id, local_date, local_time, type,
                             title, note, post_id, created_by, updated_by)
     values ($1, $2, $3, $4, '12:30', 'reel', $5, 'Nota per chi prepara', $6, $7, $7)`,
    [randomUUID(), org, workspaceId, localDate, `Reel del ${localDate}`, postId, owner],
  )
}

async function setPlanModule(on: boolean) {
  await admin.query(
    `update organizations
     set settings = settings || jsonb_build_object('modules', jsonb_build_object('plan', $2::boolean))
     where id = $1`,
    [org, on],
  )
}

beforeAll(async () => {
  tdb = await startTestDatabase()
  handle = createDb(tdb.runtimeUrl, { max: 3, applicationName: 'print-test' })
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
    editor = await s.user()
    viewer = await s.user()
    await s.member(org, owner, 'owner')
    await s.member(org, editor, 'member')
    await s.member(org, viewer, 'member')
    forno = await s.workspace(org, { name: 'Forno Luce' })
    gino = await s.workspace(org, { name: 'Pizzeria Da Gino' })
    await s.workspaceMember(org, forno, editor, 'editor')
    await s.workspaceMember(org, forno, viewer, 'viewer')
  })
  // the seed names a client by its id
  fornoSlug = forno
  ginoSlug = gino
  await setPlanModule(true)
}, 120_000)

afterAll(async () => {
  await admin.end()
  await handle.close()
  await tdb.stop()
})

describe('the print of the client’s calendar', () => {
  test('the view of a link with the options asked, read with the person’s rights', async () => {
    const ahead = await post(forno, '2026-12-20T10:00:00Z')
    await planItem(forno, '2026-12-22')
    const print = await getClientPrint({ uow, clock }, actor(owner, 'owner'), {
      workspaceSlug: fornoSlug,
      options: { ...ALL, caption: false, plan: false },
    })
    expect(print.workspaceId).toBe(forno)
    expect(print.view).toMatchObject({ clientName: 'Forno Luce', today: '2026-12-10' })
    const posts = print.view.months.flatMap((m) => m.posts)
    expect(posts.find((p) => p.id === ahead)).toMatchObject({ caption: null })
    expect(print.view.months.flatMap((m) => m.plan)).toEqual([])
    expect(JSON.stringify(print)).not.toContain('Nota per chi prepara')
  })

  test('an Editor or a Viewer of the client, or a client not seen, is «not found»', async () => {
    for (const who of [editor, viewer])
      await expect(
        getClientPrint({ uow, clock }, actor(who), { workspaceSlug: fornoSlug, options: ALL }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      getClientPrint({ uow, clock }, actor(editor), { workspaceSlug: ginoSlug, options: ALL }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      getClientPrint({ uow, clock }, actor(owner, 'owner'), {
        workspaceSlug: 'non-esiste',
        options: ALL,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

test('a client of another agency is «not found», whatever its address', async () => {
  let other = ''
  let stranger = ''
  await seed(tdb.runtimeUrl, async (s) => {
    other = await s.organization()
    stranger = await s.user()
    await s.member(other, stranger, 'owner')
  })
  const outsider: OrgActor = {
    organizationId: other,
    userId: stranger,
    platformRole: null,
    orgRole: 'owner',
    memberships: new Map(),
  }
  await expect(
    getClientPrint({ uow, clock }, outsider, { workspaceSlug: fornoSlug, options: ALL }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(
    getPlanPrint({ uow, clock }, outsider, { workspaceSlug: fornoSlug, from: '2026-12' }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

describe('the print of the plan', () => {
  test('the month shown and the next ones with contents, prepared ones too, no note', async () => {
    const scheduled = await post(gino, '2027-02-03T10:00:00Z')
    await planItem(gino, '2026-11-05')
    await planItem(gino, '2027-02-03', scheduled)
    const print = await getPlanPrint({ uow, clock }, actor(owner, 'owner'), {
      workspaceSlug: ginoSlug,
      from: '2026-11',
    })
    expect(print.view.months.map((m) => m.month)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ])
    // the plan only: no post, the scheduled content still in it
    expect(print.view.months.flatMap((m) => m.posts)).toEqual([])
    expect(print.view.months.flatMap((m) => m.plan.map((i) => i.localDate))).toEqual([
      '2026-11-05',
      '2027-02-03',
    ])
    expect(JSON.stringify(print)).not.toContain('Nota per chi prepara')
  })

  test('at most 6 months; the month shown even when empty', async () => {
    await planItem(gino, '2027-04-15')
    await planItem(gino, '2027-06-01')
    const far = await getPlanPrint({ uow, clock }, actor(owner, 'owner'), {
      workspaceSlug: ginoSlug,
      from: '2026-11',
    })
    // the sixth is April: June is past it
    expect(far.view.months.map((m) => m.month)).toHaveLength(6)
    expect(far.view.months.at(-1)?.month).toBe('2027-04')
    const empty = await getPlanPrint({ uow, clock }, actor(owner, 'owner'), {
      workspaceSlug: ginoSlug,
      from: '2030-01',
    })
    expect(empty.view.months.map((m) => m.month)).toEqual(['2030-01'])
  })

  test('a Viewer of the client prints it; one who does not see the client does not', async () => {
    await expect(
      getPlanPrint({ uow, clock }, actor(viewer), { workspaceSlug: fornoSlug, from: '2026-12' }),
    ).resolves.toMatchObject({ workspaceId: forno })
    await expect(
      getPlanPrint({ uow, clock }, actor(viewer), { workspaceSlug: ginoSlug, from: '2026-12' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('with the module off the plan is «not found»', async () => {
    await setPlanModule(false)
    try {
      await expect(
        getPlanPrint({ uow, clock }, actor(owner, 'owner'), {
          workspaceSlug: fornoSlug,
          from: '2026-12',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // and the calendar prints without «In preparazione»
      const print = await getClientPrint({ uow, clock }, actor(owner, 'owner'), {
        workspaceSlug: fornoSlug,
        options: ALL,
      })
      expect(print.view.months.flatMap((m) => m.plan)).toEqual([])
    } finally {
      await setPlanModule(true)
    }
  })
})

describe('a reel’s cover photo', () => {
  test('is the picture of the reel in the view, and its thumbnail opens under the link', async () => {
    const video = await mediaOf('video')
    const photo = await mediaOf('image')
    const other = await mediaOf('image')
    const reel = await post(forno, '2026-12-15T10:00:00Z', 'reel')
    await admin.query(
      `insert into post_media (organization_id, workspace_id, post_id, position, media_id,
                               cover_media_id)
       values ($1, $2, $3, 0, $4, $5)`,
      [org, forno, reel, video, photo],
    )
    const linkId = randomUUID()
    await admin.query(
      `insert into share_links (id, organization_id, workspace_id, token_hash, label, created_by,
                                options)
       values ($1, $2, $3, sha256(convert_to($5, 'UTF8')), 'Per Marco', $4, '{}')`,
      [linkId, org, forno, owner, linkId],
    )
    const link = { organizationId: org, workspaceId: forno, linkId, state: 'active' as const }
    const view = await getClientView({ uow, clock }, link)
    const shown = view?.months.flatMap((m) => m.posts).find((p) => p.id === reel)
    expect(shown?.cover).toBe(photo)
    const files = new Map<string, Buffer>()
    const storage = {
      get: (key: string) => {
        const body = files.get(key) ?? Buffer.from('jpeg')
        return Promise.resolve({ body: [body], size: body.length })
      },
    }
    const read = (mediaId: string, ext: 'jpg' | 'mp4') =>
      readShareFile({ uow, clock, storage } as never, link, { mediaId, ext, range: null })
    expect(await read(photo, 'jpg')).not.toBeNull()
    // the cover is a picture: never a video copy; a photo of no post stays closed
    expect(await read(photo, 'mp4')).toBeNull()
    expect(await read(other, 'jpg')).toBeNull()
  })
})

async function mediaOf(kind: 'image' | 'video'): Promise<string> {
  let id = ''
  await seed(tdb.runtimeUrl, async (s) => {
    id = await s.media(org, forno, {
      kind,
      uploadedBy: owner,
      variants: [
        {
          purpose: 'thumbnail',
          storageKey: `org/${org}/thumb/${randomUUID()}`,
          mime: 'image/jpeg',
          sizeBytes: 4,
        },
      ],
    })
  })
  return id
}
