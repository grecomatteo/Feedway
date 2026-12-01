import { randomBytes, randomUUID } from 'node:crypto'
import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import pg from 'pg'
import { createPost, schedulePost, type PostsDeps } from '@app/application'
import { PREPARE_LEAD_MINUTES, instantToZoned, type OrgActor } from '@app/domain'
import { createPasswordHasher, type Runtime } from '@app/infrastructure'
import { jpegOfSizeWithGps, seed } from '@app/infrastructure/testing'
import { LOAD, META_MOCK } from '@app/meta-mock'

// The load test's data (plan 11 Task 6, spec §6.4): 50 agencies of 10 clients, 2.000 accounts of
// the fake Graph API, 20.000 posts in the month, files with their copies, people with roles.
// What the product writes (agency key, Meta app, connection, accounts, the photos the worker
// processes, the posts of the peak minute) goes through the product's own code; the bulk of the
// month's posts is copied with SQL from what that code wrote, to be quick.

export const WORLD = {
  agencies: 50,
  clientsPerAgency: 10,
  /** pages of each agency, each with its Instagram profile (fake Graph API, `LOAD`) */
  pagesPerAgency: 20,
  postsPerClient: 40,
  /** clients of each agency with posts in the peak minute, two posts each */
  peakClientsPerAgency: 2,
} as const

export const TIME_ZONE = 'Europe/Rome'
/** Low entropy on purpose: a made-up value of a throwaway database, not a secret. */
export const LOAD_PASSWORD = 'carico-cavallo-batteria-graffetta'

export interface SeedEnv {
  runtime: Runtime
  /** the database as `postgres`, for the bulk rows and the checks */
  admin: pg.Client
  runtimeUrl: string
  mediaRoot: string
}

export interface Agency {
  index: number
  organizationId: string
  ownerId: string
  workspaceIds: string[]
  /** the accounts of each client: [page, its Instagram] × 2 */
  accountsByWorkspace: string[][]
  /** the photo processed by the worker, in the clients with posts in the peak minute */
  photoByWorkspace: Map<string, string>
}

const actorOf = (a: Pick<Agency, 'organizationId' | 'ownerId'>): OrgActor => ({
  userId: a.ownerId,
  platformRole: null,
  organizationId: a.organizationId,
  orgRole: 'owner',
  memberships: new Map(),
})

export function postsDeps(runtime: Runtime): PostsDeps {
  return {
    uow: runtime.uow,
    clock: runtime.clock,
    queue: runtime.queue,
    logger: runtime.logger,
    ids: runtime.ids,
    newPublicToken: runtime.newPublicToken,
    platformRules: runtime.platformRules,
    publishingHistory: runtime.publishingHistory,
  }
}

/**
 * An agency as the install and «Aggiungi account» leave it: owner, admin and two members, its
 * data key and Meta app, the system user's connection with its 40 accounts, 10 clients with 4
 * accounts each, and a photo uploaded in the clients of the peak minute.
 */
export async function createAgency(env: SeedEnv, index: number): Promise<Agency> {
  const { runtime, admin } = env
  const people = await seed(env.runtimeUrl, async (s) => {
    const org = await s.organization()
    const owner = await s.user({ email: `titolare-${String(index)}@carico.test`, name: 'Titolare' })
    const adminId = await s.user({ email: `admin-${String(index)}@carico.test`, name: 'Admin' })
    const members = [
      await s.user({ email: `social-${String(index)}@carico.test`, name: 'Social media manager' }),
      await s.user({ email: `grafica-${String(index)}@carico.test`, name: 'Grafica' }),
    ]
    await s.member(org, owner, 'owner')
    await s.member(org, adminId, 'admin')
    for (const m of members) await s.member(org, m, 'member')
    const workspaceIds: string[] = []
    for (let w = 0; w < WORLD.clientsPerAgency; w += 1) {
      const ws = await s.workspace(org, { name: `Cliente ${String(index + 1)}.${String(w + 1)}` })
      workspaceIds.push(ws)
      // the social media manager in every client, the designer in half of them
      await s.workspaceMember(org, ws, members[0] ?? '', 'manager')
      if (w % 2 === 0) await s.workspaceMember(org, ws, members[1] ?? '', 'editor')
    }
    return { org, owner, members, workspaceIds }
  })
  const agency: Agency = {
    index,
    organizationId: people.org,
    ownerId: people.owner,
    workspaceIds: people.workspaceIds,
    accountsByWorkspace: [],
    photoByWorkspace: new Map(),
  }
  const { organizationId, ownerId } = agency
  // the social media manager signs in for the reads (a member: no second factor to set up)
  const hash = await createPasswordHasher().hash(LOAD_PASSWORD)
  for (const userId of people.members)
    await admin.query(
      `insert into accounts (id, account_id, provider_id, user_id, password, updated_at)
       values ($1, $2::text, 'credential', $2::uuid, $3, now())`,
      [randomUUID(), userId, hash],
    )

  await runtime.uow.run({ organizationId, userId: ownerId }, async (tx) => {
    await runtime.keyRing.createOrganizationKey(tx, organizationId)
    await runtime.integrations.replace(tx, organizationId, 'meta', {
      config: {
        appId: META_MOCK.app.id,
        configId: null,
        businessId: null,
        dataUseCheckupDueOn: null,
        appLive: true,
      },
      secret: META_MOCK.app.secret,
      updatedBy: ownerId,
      expectedVersion: null,
      verifiedAt: new Date(),
    })
  })
  const accounts = await runtime.uow.run({ organizationId, userId: ownerId }, async (tx) => {
    const connectionId = runtime.ids.newId()
    const sealed = await runtime.connectionTokens.seal(
      tx,
      { organizationId, id: connectionId },
      LOAD.token(index),
    )
    await tx.connections.create({
      id: connectionId,
      organizationId,
      kind: 'meta_system_user',
      externalUserId: LOAD.systemUser(index),
      connectedBy: ownerId,
      ...sealed,
      expiresAt: null,
    })
    await tx.connections.setStatus(organizationId, connectionId, 'active')
    const byPage: [string, string][] = []
    for (let p = 0; p < WORLD.pagesPerAgency; p += 1) {
      const page = LOAD.page(index, p)
      const common = { organizationId, pageId: page, connectionId, avatarUrl: null, at: new Date() }
      const fb = await tx.accounts.upsertImported({
        ...common,
        platform: 'facebook',
        externalId: page,
        name: `Pagina ${String(index + 1)}.${String(p + 1)}`,
        username: null,
      })
      const ig = await tx.accounts.upsertImported({
        ...common,
        platform: 'instagram',
        externalId: LOAD.instagram(index, p),
        name: `Profilo ${String(index + 1)}.${String(p + 1)}`,
        username: `carico.${String(index + 1)}.${String(p + 1)}`,
      })
      byPage.push([fb.id, ig.id])
    }
    const perWorkspace: string[][] = []
    for (const [w, workspaceId] of agency.workspaceIds.entries()) {
      const pair = [...(byPage[2 * w] ?? []), ...(byPage[2 * w + 1] ?? [])]
      for (const accountId of pair)
        await tx.workspaceAccounts.assign(organizationId, workspaceId, accountId)
      perWorkspace.push(pair)
    }
    return perWorkspace
  })
  agency.accountsByWorkspace = accounts
  // green, as after the first health check
  await admin.query("update social_accounts set health = 'ok' where organization_id = $1", [
    organizationId,
  ])
  return agency
}

/** Uploads a photo in each client of the peak minute and asks the worker to process it. */
export async function uploadPhotos(env: SeedEnv, agencies: readonly Agency[]): Promise<void> {
  const bytes = await jpegOfSizeWithGps(1080, 1350)
  for (const agency of agencies)
    for (const workspaceId of agency.workspaceIds.slice(0, WORLD.peakClientsPerAgency)) {
      const id = await seed(env.runtimeUrl, (s) =>
        s.media(agency.organizationId, workspaceId, {
          uploadedBy: agency.ownerId,
          kind: 'image',
          status: 'processing',
        }),
      )
      const key = `org/${agency.organizationId}/media/${id}/original.jpg`
      await env.runtime.storage.put(key, bytes, { contentType: 'image/jpeg' })
      await env.admin.query(
        "update media set storage_key = $2, mime = 'image/jpeg', size_bytes = $3, original_name = 'foto.jpg' where id = $1",
        [id, key, bytes.length],
      )
      await env.runtime.queue.send('media.process', {
        organizationId: agency.organizationId,
        mediaId: id,
      })
      agency.photoByWorkspace.set(workspaceId, id)
    }
}

/** Waits until the worker has processed every photo; the ones that failed are an error. */
export async function waitForPhotos(
  env: SeedEnv,
  agencies: readonly Agency[],
  timeoutMs = 20 * 60_000,
): Promise<void> {
  const ids = agencies.flatMap((a) => [...a.photoByWorkspace.values()])
  const until = Date.now() + timeoutMs
  for (;;) {
    const { rows } = await env.admin.query<{ status: string; n: number }>(
      'select status, count(*)::int as n from media where id = any($1::uuid[]) group by status',
      [ids],
    )
    const counts = Object.fromEntries(rows.map((r) => [r.status, r.n]))
    if ((counts.ready ?? 0) === ids.length) return
    if ((counts.failed ?? 0) > 0) throw new Error(`photos failed: ${JSON.stringify(counts)}`)
    if (Date.now() > until) throw new Error(`photos not ready in time: ${JSON.stringify(counts)}`)
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
}

interface VariantRow {
  purpose: string
  storage_key: string
  mime: string
  size_bytes: string
  width: number | null
  height: number | null
}

/**
 * A copy of a processed photo in another client of the same agency, with its copies' files:
 * the clients without posts in the peak minute get their library this way.
 */
async function clonePhoto(
  env: SeedEnv,
  agency: Agency,
  sourceId: string,
  workspaceId: string,
): Promise<string> {
  const id = randomUUID()
  const { admin } = env
  await admin.query(
    `insert into media (id, organization_id, workspace_id, uploaded_by, kind, status, original_name,
                        mime, size_bytes, sha256, width, height, analysis, checks, storage_key)
     select $1, organization_id, $2, uploaded_by, kind, status, original_name, mime, size_bytes,
            sha256, width, height, analysis, checks, null
       from media where id = $3`,
    [id, workspaceId, sourceId],
  )
  await admin.query(
    'insert into library_items (organization_id, workspace_id, media_id) values ($1, $2, $3)',
    [agency.organizationId, workspaceId, id],
  )
  const { rows } = await admin.query<VariantRow>(
    `select purpose, storage_key, mime, size_bytes, width, height from media_variants
      where media_id = $1 and recipe = '' and status = 'ready'`,
    [sourceId],
  )
  for (const v of rows) {
    const key = v.storage_key.replace(sourceId, id)
    const to = join(env.mediaRoot, key)
    await mkdir(dirname(to), { recursive: true })
    await copyFile(join(env.mediaRoot, v.storage_key), to)
    await admin.query(
      `insert into media_variants (id, organization_id, media_id, purpose, storage_key, public_token,
                                   mime, size_bytes, width, height)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        randomUUID(),
        agency.organizationId,
        id,
        v.purpose,
        key,
        v.purpose === 'preview' || v.purpose === 'master'
          ? null
          : randomBytes(24).toString('base64url').slice(0, 32),
        v.mime,
        v.size_bytes,
        v.width,
        v.height,
      ],
    )
  }
  return id
}

/** What a photo post's draft holds, as the editor writes it: the bulk copies its options. */
export async function templateOptions(env: SeedEnv, agency: Agency): Promise<unknown> {
  const workspaceId = agency.workspaceIds[0] ?? ''
  const photo = agency.photoByWorkspace.get(workspaceId)
  if (photo === undefined) throw new Error('no photo in the first client')
  const draft = await createPost(
    postsDeps(env.runtime),
    actorOf(agency),
    {
      workspaceId,
      type: 'photo',
      mediaIds: [photo],
      caption: { common: 'Bozza di riferimento della prova di carico' },
      destinations: (agency.accountsByWorkspace[0] ?? []).map((accountId) => ({ accountId })),
    },
    { ip: null },
  )
  const { rows } = await env.admin.query<{ options: unknown }>(
    'select options from posts where id = $1',
    [draft.id],
  )
  return rows[0]?.options
}

/**
 * The month of each client of the agency: 40 posts from 20 days ago to 10 days ahead, on its
 * pages and profiles. Published in the past (with their attempts), scheduled from tomorrow, a
 * draft one time in ten and in between: none is due while the test runs.
 */
export async function bulkPosts(
  env: SeedEnv,
  agency: Agency,
  options: unknown,
  now = new Date(),
): Promise<void> {
  const { admin } = env
  const source = [...agency.photoByWorkspace.values()][0]
  if (source === undefined) throw new Error('the agency has no processed photo')
  for (const [w, workspaceId] of agency.workspaceIds.entries()) {
    const mediaId =
      agency.photoByWorkspace.get(workspaceId) ??
      (await clonePhoto(env, agency, source, workspaceId))
    const accounts = agency.accountsByWorkspace[w] ?? []
    await admin.query('begin')
    try {
      await admin.query(BULK_SQL, [
        agency.organizationId,
        workspaceId,
        agency.ownerId,
        mediaId,
        accounts,
        JSON.stringify(options),
        new Date(now.getTime() - 20 * 86_400_000),
        WORLD.postsPerClient,
        now,
      ])
      await admin.query('commit')
    } catch (error) {
      await admin.query('rollback')
      throw error
    }
  }
}

// $1 org, $2 workspace, $3 owner, $4 media, $5 the client's accounts, $6 options, $7 first
// day, $8 posts, $9 now. Each post goes to a page and its profile (accounts 0–1 or 2–3), every
// 18 hours from the first day; ids are random, the rows as the product writes them.
const BULK_SQL = `
with plan as (
  select gen_random_uuid() as id, n,
         date_trunc('minute', $7::timestamptz + n * interval '18 hours') as at
    from generate_series(0, $8::int - 1) as n
), kind as (
  select plan.*,
         case when n % 10 = 9 then 'draft'
              when at < $9::timestamptz - interval '1 hour' then 'published'
              when at > $9::timestamptz + interval '1 day' then 'scheduled'
              else 'draft' end as status
    from plan
), posts_in as (
  insert into posts (id, organization_id, workspace_id, type, caption, scheduled_at, timezone,
                     status, options, created_by, scheduled_by, updated_by, created_at, updated_at)
  select id, $1, $2, 'photo', 'Post della prova di carico n. ' || (n + 1), at, '${TIME_ZONE}',
         status, $6::jsonb, $3, case when status = 'draft' then null else $3::uuid end, $3,
         at - interval '3 days', at - interval '3 days'
    from kind
  returning id
), media_in as (
  insert into post_media (organization_id, workspace_id, post_id, position, media_id)
  select $1, $2, id, 0, $4 from kind
), targets as (
  select gen_random_uuid() as target_id, kind.*, account_id
    from kind,
         unnest(($5::uuid[])[(n % 2) * 2 + 1 : (n % 2) * 2 + 2]) as account_id
), targets_in as (
  insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status,
                            external_post_id, permalink, published_at, verified_at,
                            next_attempt_at, attempts)
  select target_id, $1, $2, id, account_id, status,
         case when status = 'published' then '1800' || (floor(random() * 1e12))::bigint end,
         case when status = 'published' then 'https://www.instagram.com/p/carico' || n || '/' end,
         case when status = 'published' then at + interval '4 seconds' end,
         case when status = 'published' then at + interval '3 minutes' end,
         case when status = 'scheduled' then at - interval '15 minutes' end,
         case when status = 'published' then 1 else 0 end
    from targets
)
insert into target_attempts (id, organization_id, workspace_id, target_id, step, outcome,
                             duration_ms, created_at, updated_at)
select gen_random_uuid(), $1, $2, target_id, step, 'done', 1200, at, at
  from targets, unnest(array['prepare', 'publish']) as step
 where status = 'published'
`

export interface PeakPost {
  postId: string
  organizationId: string
}

/** The next whole minute at least five minutes from now, as a person would schedule it. */
/**
 * The peak's minute: past the preparations' lead, so they start PREPARE_LEAD_MINUTES before the
 * time as they do for a post scheduled the day before, plus two minutes to schedule the 200
 * posts. Five minutes, as at first, crowded the preparations into the publishing minute.
 */
export function peakMinute(now = new Date()): Date {
  const lead = (PREPARE_LEAD_MINUTES + 2) * 60_000
  return new Date(Math.ceil((now.getTime() + lead) / 60_000) * 60_000)
}

/**
 * The peak: two posts in each client of the peak minute, on a page and its profile, scheduled
 * through the panel's use cases for the same minute. 200 posts, 400 destinations.
 */
export async function schedulePeak(
  env: SeedEnv,
  agencies: readonly Agency[],
  at: Date,
): Promise<PeakPost[]> {
  const { localDate, localTime } = instantToZoned(at, TIME_ZONE)
  const deps = postsDeps(env.runtime)
  const posted: PeakPost[] = []
  for (const agency of agencies)
    for (const [w, workspaceId] of agency.workspaceIds
      .slice(0, WORLD.peakClientsPerAgency)
      .entries()) {
      const photo = agency.photoByWorkspace.get(workspaceId)
      const accounts = agency.accountsByWorkspace[w] ?? []
      if (photo === undefined) throw new Error('no photo in a client of the peak')
      for (const pair of [accounts.slice(0, 2), accounts.slice(2, 4)]) {
        const draft = await createPost(
          deps,
          actorOf(agency),
          {
            workspaceId,
            type: 'photo',
            mediaIds: [photo],
            caption: { common: 'Pane caldo alle 18, prova di carico' },
            destinations: pair.map((accountId) => ({ accountId })),
            when: { localDate, localTime },
          },
          { ip: null },
        )
        const post = await schedulePost(
          deps,
          actorOf(agency),
          { workspaceId, postId: draft.id, version: draft.version },
          { ip: null },
        ).catch((error: unknown) => {
          const details = (error as { details?: unknown }).details
          throw new Error(`not scheduled: ${JSON.stringify(details)}`, { cause: error })
        })
        posted.push({ postId: post.id, organizationId: agency.organizationId })
      }
    }
  return posted
}
