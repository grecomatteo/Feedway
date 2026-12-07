import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  createFolder,
  createPost,
  prepareTarget,
  publishNow,
  publishTarget,
  updateMedia,
} from '@app/application'
import { instantToZoned } from '@app/domain'
import type { Runtime } from '@app/infrastructure'
import { startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime } from '../../tests/accounts-jobs.js'
import {
  postStatusOf,
  postsDeps,
  publicHost,
  publishingWorld,
  readyPhoto,
  targetsOf,
  testClock,
  workerDeps,
  type PublishingWorld,
} from '../../tests/publishing.js'

// «Una cartella per ogni post» (prova 0.19.0, punto 2.3b): when the agency turned it on, a post
// that goes out puts the files it used, still outside any folder, into a folder named after it.

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client
let host: Awaited<ReturnType<typeof publicHost>>

beforeAll(async () => {
  tdb = await startTestDatabase()
  mock = await startMetaMock()
  runtime = await accountsRuntime(tdb, mock)
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  host = await publicHost()
}, 120_000)

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await mock.stop()
  await host.stop()
  await tdb.stop()
})

async function turnOn(world: PublishingWorld) {
  await admin.query(
    `update organizations set settings = settings || '{"postFolders": true}'::jsonb where id = $1`,
    [world.organizationId],
  )
}

/** A post with these files, out at once on both accounts. */
async function publishedPost(
  world: PublishingWorld,
  mediaIds: string[],
  caption: string,
  together = false,
) {
  const now = new Date()
  const panel = { ...postsDeps(runtime), clock: testClock(now) }
  const draft = await createPost(
    panel,
    world.actor,
    {
      workspaceId: world.workspaceId,
      type: mediaIds.length > 1 ? 'carousel' : 'photo',
      mediaIds,
      caption: { common: caption },
      destinations: [
        { accountId: world.accounts.facebook },
        { accountId: world.accounts.instagram },
      ],
      when: null,
    },
    { ip: null },
  )
  await publishNow(
    panel,
    world.actor,
    { workspaceId: world.workspaceId, postId: draft.id, version: draft.version },
    { ip: null },
  )
  const deps = workerDeps(runtime, testClock(now), host.url)
  for (const step of [prepareTarget, publishTarget]) {
    const jobs = (await targetsOf(admin, draft.id)).map((t) => ({
      organizationId: world.organizationId,
      targetId: t.id,
      generation: t.generation,
    }))
    // both destinations out at the same moment: the filing of each runs side by side
    if (together && step === publishTarget) await Promise.all(jobs.map((j) => step(deps, j)))
    else for (const j of jobs) await step(deps, j)
  }
  expect(await postStatusOf(admin, draft.id)).toBe('published')
  return { postId: draft.id, day: instantToZoned(now, 'Europe/Rome').localDate }
}

async function foldersOf(world: PublishingWorld) {
  const { rows } = await admin.query<{ id: string; name: string; parent_id: string | null }>(
    'select id, name, parent_id from library_folders where workspace_id = $1 order by created_at',
    [world.workspaceId],
  )
  return rows
}

async function folderOf(mediaId: string) {
  const { rows } = await admin.query<{ folder_id: string | null }>(
    'select folder_id from library_items where media_id = $1',
    [mediaId],
  )
  return rows[0]?.folder_id ?? null
}

test('turned on: the post that goes out puts its files in a folder named after it, once', async () => {
  const world = await publishingWorld(tdb, runtime)
  await turnOn(world)
  const first = await readyPhoto(tdb, runtime, admin, world)
  const second = await readyPhoto(tdb, runtime, admin, world)
  const { day } = await publishedPost(
    world,
    [first, second],
    "Calendario dell'Avvento\nOgni giorno una sorpresa #natale",
  )
  // two destinations out, one folder
  const folders = await foldersOf(world)
  expect(folders).toHaveLength(1)
  expect(folders[0]?.name).toBe(`${day} Carosello – Calendario dell'Avvento`)
  expect(folders[0]?.parent_id).toBeNull()
  expect(await folderOf(first)).toBe(folders[0]?.id)
  expect(await folderOf(second)).toBe(folders[0]?.id)
})

test('off, as it starts: the files stay where they are', async () => {
  const world = await publishingWorld(tdb, runtime)
  const photo = await readyPhoto(tdb, runtime, admin, world)
  await publishedPost(world, [photo], 'Pane caldo adesso')
  expect(await foldersOf(world)).toEqual([])
  expect(await folderOf(photo)).toBeNull()
})

test('a file already in a folder stays there; a post with nothing to file makes no folder', async () => {
  const world = await publishingWorld(tdb, runtime)
  await turnOn(world)
  const filed = await readyPhoto(tdb, runtime, admin, world)
  const loose = await readyPhoto(tdb, runtime, admin, world)
  const deps = postsDeps(runtime)
  const natale = await createFolder(deps, world.actor, {
    workspaceId: world.workspaceId,
    name: 'Natale',
    parentId: null,
  })
  await updateMedia(deps, world.actor, {
    workspaceId: world.workspaceId,
    mediaId: filed,
    folderId: natale.id,
  })

  const { day } = await publishedPost(world, [filed, loose], 'Pane caldo adesso')
  expect(await folderOf(filed)).toBe(natale.id)
  const made = (await foldersOf(world)).filter((f) => f.id !== natale.id)
  expect(made.map((f) => f.name)).toEqual([`${day} Carosello – Pane caldo adesso`])
  expect(await folderOf(loose)).toBe(made[0]?.id)

  // the same files again: all in folders, nothing new
  await publishedPost(world, [filed, loose], 'Pane caldo adesso')
  expect(await foldersOf(world)).toHaveLength(2)
})

test('the same name on the same day gets a number', async () => {
  const world = await publishingWorld(tdb, runtime)
  await turnOn(world)
  const one = await readyPhoto(tdb, runtime, admin, world)
  const { day } = await publishedPost(world, [one], 'Pane caldo adesso')
  const two = await readyPhoto(tdb, runtime, admin, world)
  await publishedPost(world, [two], 'Pane caldo adesso')
  expect((await foldersOf(world)).map((f) => f.name)).toEqual([
    `${day} Foto – Pane caldo adesso`,
    `${day} Foto – Pane caldo adesso (2)`,
  ])
})

test('two destinations out at the same moment make one folder with every file', async () => {
  const world = await publishingWorld(tdb, runtime)
  await turnOn(world)
  const first = await readyPhoto(tdb, runtime, admin, world)
  const second = await readyPhoto(tdb, runtime, admin, world)
  const { day } = await publishedPost(world, [first, second], 'Insieme', true)
  const folders = await foldersOf(world)
  expect(folders.map((f) => f.name)).toEqual([`${day} Carosello – Insieme`])
  expect(await folderOf(first)).toBe(folders[0]?.id)
  expect(await folderOf(second)).toBe(folders[0]?.id)
})
