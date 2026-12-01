import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createRuntime, type Runtime } from '@app/infrastructure'
import { seed, startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { agency, handlerDeps, recordingQueue, type Agency } from '../../tests/accounts-jobs.js'
import { maintenanceCleanup } from './maintenance-cleanup.js'

// `maintenance.cleanup` (plan 11 Task 3, P5): every night what is past its time goes, through
// each module's own function, agency by agency in its scope; what is not past it, or still
// used, stays; the files left without a row go after 24 hours, only under the closed list of
// folders; each run is a row of `maintenance_runs`.

let tdb: TestDatabase
let runtime: Runtime
let admin: pg.Client
let mediaRoot: string

const HOUR = 3_600_000
const DAY = 24 * HOUR
// the database's own clock decides the activity log's month (`audit_purge`): the same now
const NOW = new Date()
const ago = (ms: number) => new Date(NOW.getTime() - ms)

beforeAll(async () => {
  tdb = await startTestDatabase()
  mediaRoot = await mkdtemp(join(tmpdir(), 'maintenance-'))
  runtime = await createRuntime(
    {
      nodeEnv: 'production',
      databaseUrl: tdb.runtimeUrl,
      encryptionKey: randomBytes(32),
      logLevel: 'error',
      mediaRoot,
      metaMode: 'mock',
      metaGraphVersion: 'v25.0',
      // never called: the clean-up talks to no platform
      metaMockUrl: 'http://127.0.0.1:9',
      telegramApiUrl: new URL('http://127.0.0.1:9'),
    },
    'worker',
  )
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
}, 120_000)

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await tdb.stop()
})

let a: Agency
let b: Agency
let wsA: string

beforeEach(async () => {
  a = await agency(tdb, runtime)
  b = await agency(tdb, runtime)
  wsA = await seed(tdb.runtimeUrl, (s) => s.workspace(a.organizationId, { name: 'Forno Luce' }))
})

const run = () =>
  maintenanceCleanup({ id: 'job', name: 'maintenance.cleanup', data: {} } as never, {
    ...handlerDeps(runtime, recordingQueue()),
    clock: { now: () => NOW },
  })

const exists = async (table: string, id: string) =>
  (await admin.query(`select 1 from ${table} where id = $1`, [id])).rowCount === 1

async function notification(
  organizationId: string | null,
  userId: string,
  at: Date,
  readAt: Date | null,
): Promise<string> {
  const id = randomUUID()
  await admin.query(
    `insert into notifications (id, organization_id, user_id, event_id, kind, level, read_at,
                                created_at)
     values ($1, $2, $3, $4, 'post.confirmed', 'info', $5, $6)`,
    [id, organizationId, userId, randomUUID(), readAt, at],
  )
  return id
}

async function delivery(
  organizationId: string | null,
  userId: string,
  notificationId: string,
  status: string,
  at: Date,
): Promise<string> {
  const id = randomUUID()
  await admin.query(
    `insert into notification_deliveries (id, organization_id, user_id, notification_id, kind,
                                          channel, status, created_at)
     values ($1, $2, $3, $4, 'post.confirmed', $5, $6, $7)`,
    [id, organizationId, userId, notificationId, 'email', status, at],
  )
  return id
}

async function event(dispatchedAt: Date | null, dedupeKey: string | null = null) {
  const id = randomUUID()
  await admin.query(
    `insert into outbox_events (id, organization_id, type, dispatched_at, dedupe_key, created_at)
     values ($1, $2, 'post.confirmed', $3, $4, $5)`,
    [id, a.organizationId, dispatchedAt, dedupeKey, dispatchedAt ?? NOW],
  )
  return id
}

async function entry(organizationId: string | null, action: string, at: Date) {
  const id = randomUUID()
  await admin.query(
    `insert into audit_log (id, organization_id, actor_id, source, action, entity, entity_id,
                            created_at)
     values ($1, $2, $3, 'panel', $4, 'post', $5, $6)`,
    [id, organizationId, a.ownerId, action, randomUUID(), at],
  )
  return id
}

async function shareLink(organizationId: string, workspaceId: string, by: string, end: object) {
  const id = randomUUID()
  const { expiresAt = null, revokedAt = null } = end as { expiresAt?: Date; revokedAt?: Date }
  await admin.query(
    `insert into share_links (id, organization_id, workspace_id, token_hash, label, created_by,
                              expires_at, revoked_at)
     values ($1, $2, $3, $4, 'Cliente', $5, $6, $7)`,
    [id, organizationId, workspaceId, randomBytes(32), by, expiresAt, revokedAt],
  )
  return id
}

async function bulkImport(finishedAt: Date | null) {
  const id = randomUUID()
  await admin.query(
    `insert into bulk_imports (id, organization_id, workspace_id, created_by, source, rows,
                               status, summary, finished_at)
     values ($1, $2, $3, $4, 'files', '[{"input":{},"outcome":null}]', $5, '{"scheduled":1}', $6)`,
    [id, a.organizationId, wsA, a.ownerId, finishedAt ? 'done' : 'running', finishedAt],
  )
  return id
}

const rowsOf = async (id: string) =>
  (
    await admin.query<{ n: number; summary: object }>(
      'select jsonb_array_length(rows) as n, summary from bulk_imports where id = $1',
      [id],
    )
  ).rows[0]

async function uploadLink(organizationId: string, workspaceId: string, by: string, exp: Date) {
  const id = randomUUID()
  await admin.query(
    `insert into upload_links (id, organization_id, workspace_id, created_by, client_name, kind,
                               max_files, expires_at)
     values ($1, $2, $3, $4, 'Claude', 'url', 1, $5)`,
    [id, organizationId, workspaceId, by, exp],
  )
  return id
}

test('notifications and deliveries go after their days, another agency is untouched', async () => {
  const n = {
    readOld: await notification(a.organizationId, a.ownerId, ago(100 * DAY), ago(91 * DAY)),
    readAtLimit: await notification(a.organizationId, a.ownerId, ago(100 * DAY), ago(90 * DAY)),
    readRecent: await notification(a.organizationId, a.ownerId, ago(100 * DAY), ago(89 * DAY)),
    unreadOld: await notification(a.organizationId, a.ownerId, ago(181 * DAY), null),
    unreadYoung: await notification(a.organizationId, a.ownerId, ago(179 * DAY), null),
    platformOld: await notification(null, a.ownerId, ago(181 * DAY), null),
    otherAgency: await notification(b.organizationId, b.ownerId, ago(400 * DAY), ago(300 * DAY)),
  }
  const d = {
    sentOld: await delivery(a.organizationId, a.ownerId, n.unreadYoung, 'sent', ago(31 * DAY)),
    pendingOld: await delivery(a.organizationId, a.ownerId, n.readRecent, 'pending', ago(31 * DAY)),
  }
  await admin.query("update notification_deliveries set channel = 'telegram' where id = $1", [
    d.pendingOld,
  ])
  const otherDelivery = await delivery(
    b.organizationId,
    b.ownerId,
    n.otherAgency,
    'sent',
    ago(31 * DAY),
  )

  await run()

  expect(await exists('notifications', n.readOld)).toBe(false)
  expect(await exists('notifications', n.readAtLimit)).toBe(true)
  expect(await exists('notifications', n.readRecent)).toBe(true)
  expect(await exists('notifications', n.unreadOld)).toBe(false)
  expect(await exists('notifications', n.unreadYoung)).toBe(true)
  expect(await exists('notifications', n.platformOld)).toBe(false)
  expect(await exists('notification_deliveries', d.sentOld)).toBe(false)
  // still to send: never removed, whatever its age
  expect(await exists('notification_deliveries', d.pendingOld)).toBe(true)
  // the other agency is cleaned too, in its own scope, by its own times
  expect(await exists('notifications', n.otherAgency)).toBe(false)
  expect(await exists('notification_deliveries', otherDelivery)).toBe(false)
})

test('the outbox keeps what is not sent, and a dedupe key for a year', async () => {
  const e = {
    sentOld: await event(ago(31 * DAY)),
    sentRecent: await event(ago(29 * DAY)),
    pending: await event(null),
    keyedMonths: await event(ago(200 * DAY), `reminder:${randomUUID()}`),
    keyedYear: await event(ago(366 * DAY), `reminder:${randomUUID()}`),
  }
  await admin.query('update outbox_events set created_at = $1 where id = $2', [
    ago(60 * DAY),
    e.pending,
  ])

  await run()

  expect(await exists('outbox_events', e.sentOld)).toBe(false)
  expect(await exists('outbox_events', e.sentRecent)).toBe(true)
  expect(await exists('outbox_events', e.pending)).toBe(true)
  expect(await exists('outbox_events', e.keyedMonths)).toBe(true)
  expect(await exists('outbox_events', e.keyedYear)).toBe(false)
})

test('the activity log keeps a month, and the notices the anonymization reads back', async () => {
  const e = {
    old: await entry(a.organizationId, 'post.updated', ago(32 * DAY)),
    month: await entry(a.organizationId, 'post.updated', ago(30 * DAY)),
    notice: await entry(a.organizationId, 'user.anonymization_scheduled', ago(60 * DAY)),
    noticeLong: await entry(a.organizationId, 'user.anonymization_scheduled', ago(761 * DAY)),
    platformOld: await entry(null, 'user.password_changed', ago(32 * DAY)),
    platformNotice: await entry(null, 'user.anonymization_skipped', ago(60 * DAY)),
    otherOld: await entry(b.organizationId, 'post.updated', ago(32 * DAY)),
  }

  await run()

  expect(await exists('audit_log', e.old)).toBe(false)
  expect(await exists('audit_log', e.month)).toBe(true)
  expect(await exists('audit_log', e.notice)).toBe(true)
  expect(await exists('audit_log', e.noticeLong)).toBe(false)
  expect(await exists('audit_log', e.platformOld)).toBe(false)
  expect(await exists('audit_log', e.platformNotice)).toBe(true)
  expect(await exists('audit_log', e.otherOld)).toBe(false)
})

test("client links, imports' rows and upload links go after their time", async () => {
  const link = (end: object) => shareLink(a.organizationId, wsA, a.ownerId, end)
  const s = {
    revokedOld: await link({ revokedAt: ago(366 * DAY) }),
    expiredOld: await link({ expiresAt: ago(366 * DAY) }),
    revokedRecent: await link({ revokedAt: ago(364 * DAY) }),
    active: await link({}),
    activeLong: await link({ expiresAt: new Date(NOW.getTime() + 30 * DAY) }),
  }
  const imports = {
    old: await bulkImport(ago(31 * DAY)),
    recent: await bulkImport(ago(29 * DAY)),
    running: await bulkImport(null),
  }
  const u = {
    old: await uploadLink(a.organizationId, wsA, a.ownerId, ago(8 * DAY)),
    recent: await uploadLink(a.organizationId, wsA, a.ownerId, ago(6 * DAY)),
  }

  await run()

  expect(await exists('share_links', s.revokedOld)).toBe(false)
  expect(await exists('share_links', s.expiredOld)).toBe(false)
  expect(await exists('share_links', s.revokedRecent)).toBe(true)
  expect(await exists('share_links', s.active)).toBe(true)
  expect(await exists('share_links', s.activeLong)).toBe(true)
  expect(await rowsOf(imports.old)).toEqual({ n: 0, summary: { scheduled: 1 } })
  expect(await rowsOf(imports.recent)).toEqual({ n: 1, summary: { scheduled: 1 } })
  expect(await rowsOf(imports.running)).toEqual({ n: 1, summary: { scheduled: 1 } })
  expect(await exists('upload_links', u.old)).toBe(false)
  expect(await exists('upload_links', u.recent)).toBe(true)
})

/** A stored file, written `age` before the run. */
async function file(key: string, age: number): Promise<string> {
  await runtime.storage.put(key, Buffer.from('12345'), { contentType: 'image/webp' })
  const at = ago(age)
  await utimes(join(mediaRoot, key), at, at)
  return key
}

const stored = async (key: string) => (await runtime.storage.get(key)) !== null

test('files without a row go after 24 hours, only in the closed list of folders', async () => {
  const org = a.organizationId
  const { mediaId, accountId, userId } = await seed(tdb.runtimeUrl, async (s) => ({
    mediaId: await s.media(org, wsA, {
      uploadedBy: a.ownerId,
      storageKey: `org/${org}/media/MEDIA/original.mov`,
    }),
    accountId: await s.account(org),
    userId: await s.user(),
  }))
  await admin.query('update media set storage_key = $1 where id = $2', [
    `org/${org}/media/${mediaId}/original.mov`,
    mediaId,
  ])
  await admin.query(
    `insert into media_variants (id, organization_id, media_id, purpose, storage_key, mime,
                                 size_bytes)
     values ($1, $2, $3, 'ig_feed', $4, 'video/mp4', 5)`,
    [randomUUID(), org, mediaId, `org/${org}/media/${mediaId}/ig_feed.mp4`],
  )
  await admin.query('update social_accounts set avatar_key = $1 where id = $2', [
    `org/${org}/accounts/${accountId}/avatar/kept`,
    accountId,
  ])
  await admin.query('insert into branding (organization_id, logo_key) values ($1, $2)', [
    org,
    `org/${org}/logo/kept`,
  ])
  // a disabled person's photo stays until the anonymization takes it
  await admin.query("update users set avatar_key = $1, status = 'disabled' where id = $2", [
    `users/${userId}/avatar/kept`,
    userId,
  ])
  const gone = randomUUID()
  await admin.query('delete from maintenance_runs')
  const f = {
    original: await file(`org/${org}/media/${mediaId}/original.mov`, 25 * HOUR),
    copy: await file(`org/${org}/media/${mediaId}/ig_feed.mp4`, 25 * HOUR),
    strayCopy: await file(`org/${org}/media/${mediaId}/reel-abc.mp4`, 25 * HOUR),
    noRow: await file(`org/${org}/media/${gone}/original.jpg`, 25 * HOUR),
    noRowYoung: await file(`org/${org}/media/${gone}/fb_photo.jpg`, 23 * HOUR),
    avatarKept: await file(`org/${org}/accounts/${accountId}/avatar/kept-64.webp`, 25 * HOUR),
    avatarOld: await file(`org/${org}/accounts/${accountId}/avatar/old.webp`, 25 * HOUR),
    logoKept: await file(`org/${org}/logo/kept.png`, 25 * HOUR),
    logoOld: await file(`org/${org}/logo/old-64.webp`, 25 * HOUR),
    logoStaging: await file(`org/${org}/logo/staging/${randomUUID()}.webp`, 25 * HOUR),
    photoKept: await file(`users/${userId}/avatar/kept.webp`, 25 * HOUR),
    photoOld: await file(`users/${userId}/avatar/old.webp`, 25 * HOUR),
    exportZip: await file(`users/${userId}/exports/${randomUUID()}.zip`, 25 * HOUR),
    clientLogo: await file(`org/${org}/workspaces/${wsA}/logo/x.webp`, 25 * HOUR),
    otherAgency: await file(`org/${b.organizationId}/media/${randomUUID()}/original.jpg`, HOUR),
  }

  await run()

  const kept = [
    f.original,
    f.copy,
    f.noRowYoung,
    f.avatarKept,
    f.logoKept,
    f.logoStaging,
    f.photoKept,
    f.exportZip,
    f.clientLogo,
    f.otherAgency,
  ]
  for (const key of kept) expect(await stored(key), key).toBe(true)
  for (const key of [f.strayCopy, f.noRow, f.avatarOld, f.logoOld, f.photoOld])
    expect(await stored(key), key).toBe(false)

  const { rows } = await admin.query<{
    status: string
    removed: Record<string, { rows: number; bytes: number }>
  }>('select status, removed from maintenance_runs')
  expect(rows[0]?.status).toBe('done')
  expect(rows[0]?.removed['orphan_files']?.rows).toBe(5)
  expect(rows[0]?.removed['orphan_files']?.bytes).toBeGreaterThanOrEqual(25)
})

test('each run is a row with what each entry removed', async () => {
  await admin.query('delete from maintenance_runs')
  await entry(a.organizationId, 'post.updated', ago(40 * DAY))

  await run()

  const { rows } = await admin.query<{
    status: string
    finished_at: Date | null
    removed: Record<string, { rows: number }>
    error_text: string | null
  }>('select status, finished_at, removed, error_text from maintenance_runs')
  expect(rows).toHaveLength(1)
  expect(rows[0]?.status).toBe('done')
  expect(rows[0]?.finished_at).not.toBeNull()
  expect(rows[0]?.error_text).toBeNull()
  expect(rows[0]?.removed['audit']?.rows).toBeGreaterThanOrEqual(1)
  for (const name of [
    'notifications',
    'deliveries',
    'outbox',
    'share_links',
    'bulk_import_rows',
    'upload_links',
    'orphan_files',
  ])
    expect(rows[0]?.removed, name).toHaveProperty(name)
})

test("an agency's scope purges only its own entries; the rules are the database's", async () => {
  const e = {
    mine: await entry(a.organizationId, 'post.updated', ago(40 * DAY)),
    other: await entry(b.organizationId, 'post.updated', ago(40 * DAY)),
    personal: await entry(null, 'user.password_changed', ago(40 * DAY)),
  }
  const removed = await runtime.uow.run({ organizationId: a.organizationId, userId: null }, (tx) =>
    tx.audit.purgeOld({ platformOnly: false, limit: 10_000 }),
  )
  expect(removed).toBeGreaterThanOrEqual(1)
  expect(await exists('audit_log', e.mine)).toBe(false)
  expect(await exists('audit_log', e.other)).toBe(true)
  expect(await exists('audit_log', e.personal)).toBe(true)
  // the platform's entries only in the system scope
  await expect(
    runtime.uow.run({ organizationId: a.organizationId, userId: null }, (tx) =>
      tx.audit.purgeOld({ platformOnly: true, limit: 10 }),
    ),
  ).rejects.toThrow()
  // the runtime role calling the function by hand still cannot reach another agency
  const runtimeDb = new pg.Client({ connectionString: tdb.runtimeUrl })
  await runtimeDb.connect()
  try {
    await runtimeDb.query('begin')
    await runtimeDb.query("select set_config('app.organization_id', $1, true)", [a.organizationId])
    await runtimeDb.query('select audit_purge(false, 100000)')
    await runtimeDb.query('commit')
  } finally {
    await runtimeDb.end()
  }
  expect(await exists('audit_log', e.other)).toBe(true)
})

test('the outbox keeps the newest of each platform alarm: the watches read it', async () => {
  await admin.query(
    "delete from outbox_events where organization_id is null and type like 'system.%'",
  )
  const alarm = async (type: string, at: Date) => {
    const id = randomUUID()
    await admin.query(
      `insert into outbox_events (id, organization_id, type, dispatched_at, created_at)
       values ($1, null, $2, $3, $3)`,
      [id, type, at],
    )
    return id
  }
  const downOld = await alarm('system.worker_down', ago(90 * DAY))
  const upOld = await alarm('system.worker_up', ago(80 * DAY))
  const downLast = await alarm('system.worker_down', ago(40 * DAY))
  await run()
  expect(await exists('outbox_events', downOld)).toBe(false)
  expect(await exists('outbox_events', upOld)).toBe(true)
  expect(await exists('outbox_events', downLast)).toBe(true)
  // the watch still sees the worker down: nothing to write again
  const { rows } = await admin.query<{ type: string }>(
    `select type from outbox_events where organization_id is null
      and type in ('system.worker_down', 'system.worker_up')
      order by created_at desc, id desc limit 1`,
  )
  expect(rows[0]?.type).toBe('system.worker_down')
})

test('the runtime role writes the run rows but cannot delete them', async () => {
  await run()
  const runtimeDb = new pg.Client({ connectionString: tdb.runtimeUrl })
  await runtimeDb.connect()
  try {
    await expect(runtimeDb.query('delete from maintenance_runs')).rejects.toThrow(
      /permission denied/,
    )
  } finally {
    await runtimeDb.end()
  }
  const { rows } = await admin.query<{ n: number }>(
    'select count(*)::int as n from maintenance_runs',
  )
  expect(rows[0]?.n).toBeGreaterThan(0)
})
