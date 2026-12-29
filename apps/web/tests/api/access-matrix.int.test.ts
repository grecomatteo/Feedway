import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { apiRoutes } from '@app/contracts'
import type { ApiContract } from '@app/contracts'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  AUDIT_ACTIONS,
  SYSTEM_PLATFORM_ACTOR,
  createOrganization,
  disableUserEverywhere,
  enableUserEverywhere,
  lockAccountFromSecurityEmail,
  reactivateOrganization,
  removePlatformTelegramBot,
  replacePlatformMailSettings,
  replacePlatformTelegramBot,
  sendPlatformTestEmail,
  sendAccountLockedNotice,
  setOrganizationLimits,
  suspendOrganization,
  removeExternalWatch,
  requestBackup,
  replaceExternalWatch,
} from '@app/application'
import type { AuditAction, JobPayloads, JobQueue } from '@app/application'
import {
  createDb,
  createLocalDiskStorage,
  createIntegrationStore,
  createKeyRing,
  createLogger,
  createMemoryMailer,
  createSignedTokens,
  createTelegramBotApi,
  createTranslate,
  createTokenService,
  createUnitOfWork,
  systemClock,
  uuidV7Generator,
} from '@app/infrastructure'
import type { Permission } from '@app/domain'
import { META_MOCK } from '@app/meta-mock'
import { TELEGRAM_MOCK } from '@app/telegram-mock'
import { MATRIX } from '@app/domain/testing'
import {
  ACTOR_ROLES,
  fill,
  namesWorkspace,
  pathValues,
  routeByKey,
  routeKey,
  SAMPLE_PART,
  SAMPLE_PART_HEADERS,
  sampleBody,
  sampleUploadStart,
  sampleQuery,
  secretsIn,
  startIsolationFixture,
  uploadForm,
} from './support/isolation-fixture.js'
import { PASSWORD } from './identity-env.js'
import type { ErrorJson } from './identity-env.js'
import type { ActorRole, IsolationFixture, SampleIds } from './support/isolation-fixture.js'

let fx: IsolationFixture

beforeAll(async () => {
  fx = await startIsolationFixture('matrix')
}, 300_000)

afterAll(async () => {
  await fx.env.stop()
})

beforeEach(async () => {
  // REAUTH_REQUIRED would hide the permission the case is about
  await fx.refreshReauth()
  // and so would the sync's 5 minutes, after the Owner's case has used them
  await fx.env.admin.pool.query(
    "delete from rate_limit_counters where key like 'hits:accounts.sync:%'",
  )
})

/**
 * What each agency route checks, as a row of the matrix (spec §10.2). `workspace`: the
 * permission is checked in the workspace the request names, so a workspace where the person has
 * no role is not found for them. `ownerOnly`: the Owner only, whatever the matrix row says of
 * Admin (spec §10.2, note 2: only the Owner names Admins and hands over the agency).
 * `signsOutActor`: success signs the actor out, so it runs in an agency of its own.
 */
interface Rule {
  permission: Permission
  level: 'organization' | 'workspace'
  ownerOnly?: true
  signsOutActor?: true
  /** the case adds the route's sample query */
  query?: true
  /**
   * The case's invite was sent by the Manager: to any other person without `users.manage` it
   * does not exist (404), whatever their role in the workspace.
   */
  sentByManager?: true
  /** Without the permission the resource does not exist for the person: 404, not 403. */
  hiddenWithout?: true
  /**
   * Nothing of anyone is reached (a draft checked, not saved): a role that holds the
   * permission on its own resources only (`own`) holds it here.
   */
  ownIsEnough?: true
  /** What the case needs there first, instead of the route's own PREPARE. */
  prepare?: Prepare
  /** Tells two rules of one route apart in the case's name. */
  label?: string
}

type Prepare = (
  ids: SampleIds,
  cookie: string,
) => Promise<{
  values?: Record<string, string>
  body?: unknown
  headers?: Record<string, string>
}>

/** The case's post statistics with a thumbnail kept: the stored preview of the case's video. */
async function withThumbnail(ids: SampleIds) {
  const { pool } = fx.env.admin
  await pool.query(
    `update post_stats set thumbnail_key = (
       select storage_key from media_variants where media_id = $2 and purpose = 'preview')
     where id = $1`,
    [ids.postStats, ids.media],
  )
  return {}
}

/** A reel of the case ready to go out: its file read by the worker, its account checked. */
async function schedulable(ids: SampleIds, status: 'draft' | 'scheduled' = 'draft') {
  const { pool } = fx.env.admin
  const { rows } = await pool.query<{ organization_id: string }>(
    'select organization_id from posts where id = $1',
    [ids.post],
  )
  const organizationId = rows[0]?.organization_id ?? ''
  await pool.query('update media set analysis = $2, checks = $3, sha256 = $4 where id = $1', [
    ids.media,
    JSON.stringify({
      kind: 'video',
      format: 'mp4',
      sizeBytes: 40_000_000,
      width: 1080,
      height: 1920,
      durationMs: 20_000,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      faststart: true,
    }),
    JSON.stringify({ fixes: [], warnings: [] }),
    randomBytes(32).toString('hex'),
  ])
  await pool.query("update social_accounts set health = 'ok' where id = $1", [ids.account])
  await pool.query(
    'insert into workspace_accounts (organization_id, workspace_id, account_id) values ($1, $2, $3)',
    [organizationId, ids.workspace, ids.account],
  )
  await pool.query(
    `update posts set scheduled_at = now() + interval '30 days', status = $2 where id = $1`,
    [ids.post, status],
  )
  await pool.query(
    `insert into post_media (organization_id, workspace_id, post_id, position, media_id)
     values ($1, $2, $3, 0, $4)`,
    [organizationId, ids.workspace, ids.post, ids.media],
  )
  await pool.query(
    `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status)
     values ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), organizationId, ids.workspace, ids.post, ids.account, status],
  )
  return {}
}

/** The case's account in the case's client, for the grid (plan 09 Task 12). */
async function gridAccount(ids: SampleIds) {
  await fx.env.admin.pool.query(
    `insert into workspace_accounts (organization_id, workspace_id, account_id)
     select organization_id, $2, id from social_accounts where id = $1
     on conflict do nothing`,
    [ids.account, ids.workspace],
  )
  return {}
}

/** The case's account in its client, and a picture's token of it as the grid gives one. */
async function gridPicture(ids: SampleIds) {
  await gridAccount(ids)
  const { rows } = await fx.env.admin.pool.query<{ organization_id: string }>(
    'select organization_id from social_accounts where id = $1',
    [ids.account],
  )
  const picture = fx.env.gridPictures.seal(
    { organizationId: rows[0]?.organization_id ?? '', accountId: ids.account },
    {
      mediaId: '1790000000000001',
      pictureUrl: `${fx.env.meta.url}/pictures/post-1.jpg?oh=0a0a&oe=6B00`,
    },
    new Date(Date.now() + 300_000),
  )
  return { values: { picture } }
}

/** The case's post and a copy of it, both scheduled on the case's account, a day apart. */
async function twoScheduled(ids: SampleIds) {
  await schedulable(ids, 'scheduled')
  const { pool } = fx.env.admin
  const copy = randomUUID()
  await pool.query(
    `insert into posts (id, organization_id, workspace_id, type, caption, status, scheduled_at,
                        timezone, options, created_by, updated_by, scheduled_by)
     select $2, organization_id, workspace_id, type, caption || ' (2)', status,
            scheduled_at + interval '1 day', timezone, options, created_by, updated_by,
            scheduled_by
       from posts where id = $1`,
    [ids.post, copy],
  )
  await pool.query(
    `insert into post_media (organization_id, workspace_id, post_id, position, media_id)
     select organization_id, workspace_id, $2, position, media_id from post_media where post_id = $1`,
    [ids.post, copy],
  )
  await pool.query(
    `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status)
     select $3, organization_id, workspace_id, $2, account_id, status
       from post_targets where post_id = $1`,
    [ids.post, copy, randomUUID()],
  )
  const { rows } = await pool.query<{ id: string; version: number }>(
    'select id, version from posts where id = any($1)',
    [[ids.post, copy]],
  )
  const version = (id: string) => rows.find((r) => r.id === id)?.version ?? 0
  return {
    body: {
      accountId: ids.account,
      a: { postId: ids.post, version: version(ids.post) },
      b: { postId: copy, version: version(copy) },
    },
  }
}

/** The case's post scheduled, with its destination where the worker left it (plan 07 Task 8). */
async function withTargetIn(ids: SampleIds, status: 'failed' | 'problem' | 'paused' | 'removed') {
  await schedulable(ids, 'scheduled')
  await fx.env.admin.pool.query(
    `update post_targets set status = $2,
            external_post_id = case when $2 = 'problem' then '17890000000000001' end
      where post_id = $1`,
    [ids.post, status],
  )
  return {}
}

/** The case's post out on Instagram with a collaborator invited (plan 09 Task 15). */
async function withInvitation(ids: SampleIds) {
  await schedulable(ids, 'scheduled')
  await fx.env.admin.pool.query(
    `update post_targets set status = 'confirmed', external_post_id = '17890000000000001',
            meta_ids = '{"platform":"instagram","collaborators":{"names":["forno.luce"],"dropped":null}}'
      where post_id = $1`,
    [ids.post],
  )
  return {}
}

/**
 * A draft of the caller in the case's workspace, made through the route; who may not write
 * there gets the case's draft, which is someone else's.
 */
const callersDraft: Prepare = async (ids, cookie) => {
  const r = await fx.env.call(
    'POST',
    `/api/v1/orgs/${ids.org}/workspaces/${ids.workspace}/posts`,
    { type: 'photo' },
    { cookie },
  )
  if (r.status !== 200) return {}
  return { values: { postId: ((await r.json()) as { id: string }).id } }
}

/** A post into «Eliminati», written directly (plan 09 Task 14). */
const intoTrash = (postId: string) =>
  fx.env.admin.pool.query('update posts set trashed_at = now() where id = $1', [postId])

/**
 * The batch of «Eliminati»: the caller's own draft where they may write one (else the case's,
 * someone else's), sent there first for «Ripristina» and «Elimina per sempre».
 */
const callersBatch =
  (trashed: boolean): Prepare =>
  async (ids, cookie) => {
    const postId = (await callersDraft(ids, cookie)).values?.postId ?? ids.post
    if (trashed) await intoTrash(postId)
    return { body: { postIds: [postId] } }
  }

/** The case's draft, someone else's, sent to «Eliminati» first. */
const anothersTrashed: Prepare = async (ids) => {
  await intoTrash(ids.post)
  return {}
}

/**
 * An import of the caller, where they may start one; `done`: just ended, so «Annulla» is open.
 * A row without a date stays a draft: nothing is scheduled.
 */
async function callersImport(ids: SampleIds, cookie: string, done: boolean) {
  const r = await fx.env.call(
    'POST',
    `/api/v1/orgs/${ids.org}/workspaces/${ids.workspace}/bulk-imports`,
    {
      source: 'files',
      rows: [
        { type: 'photo', mediaIds: [], caption: { common: '' }, destinations: [], when: null },
      ],
    },
    { cookie },
  )
  if (r.status !== 200) return {}
  const importId = ((await r.json()) as { id: string }).id
  if (done)
    await fx.env.admin.pool.query(
      `update bulk_imports set status = 'done', finished_at = now() where id = $1`,
      [importId],
    )
  return { values: { importId } }
}

/** A note of the caller on the case's post, where they may write one. */
const callersNote: Prepare = async (ids, cookie) => {
  const r = await fx.env.call(
    'POST',
    `/api/v1/orgs/${ids.org}/workspaces/${ids.workspace}/posts/${ids.post}/notes`,
    { body: 'Nota mia' },
    { cookie },
  )
  if (r.status !== 200) return {}
  return { values: { noteId: ((await r.json()) as { id: string }).id } }
}

/** Labels, templates and groups of a client: every member reads them, Manager and above change them. */
function contentSettingsRules(): Record<string, readonly Rule[]> {
  const read: Rule[] = [{ permission: 'workspace.view', level: 'workspace' }]
  const manage: Rule[] = [{ permission: 'workspace.content_settings.manage', level: 'workspace' }]
  const rules: Record<string, readonly Rule[]> = {}
  for (const [what, param] of [
    ['labels', 'labelId'],
    ['caption-templates', 'templateId'],
    ['account-groups', 'groupId'],
  ] as const) {
    const list = `/api/v1/orgs/{org}/workspaces/{id}/${what}`
    rules[`GET ${list}`] = read
    rules[`POST ${list}`] = manage
    rules[`PATCH ${list}/{${param}}`] = manage
    rules[`DELETE ${list}/{${param}}`] = manage
  }
  // the usual times (plan 09 Task 9): the same, and the next free one for every member
  rules['GET /api/v1/orgs/{org}/workspaces/{id}/time-slots'] = read
  rules['PUT /api/v1/orgs/{org}/workspaces/{id}/time-slots'] = manage
  rules['GET /api/v1/orgs/{org}/workspaces/{id}/next-free-slot'] = read
  // «Distribuisci sulle fasce libere» (plan 09 Task 10)
  rules['GET /api/v1/orgs/{org}/workspaces/{id}/free-slots'] = read
  return rules
}

const RULES: Record<string, readonly Rule[]> = {
  'GET /api/v1/orgs/{org}/settings': [
    { permission: 'organization.settings.view', level: 'organization' },
  ],
  'PATCH /api/v1/orgs/{org}/settings': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  // the agency's Meta app: the Admin sees it, only the Owner changes and tries it (spec §8.3)
  'GET /api/v1/orgs/{org}/integrations/meta': [
    { permission: 'organization.settings.view', level: 'organization' },
  ],
  'PUT /api/v1/orgs/{org}/integrations/meta': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/integrations/meta/test': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  // the agency's own Telegram bot: the Admin sees it, only the Owner changes it (plan 08 Scelta 8)
  'GET /api/v1/orgs/{org}/integrations/telegram': [
    { permission: 'organization.settings.view', level: 'organization' },
  ],
  'PUT /api/v1/orgs/{org}/integrations/telegram': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  'DELETE /api/v1/orgs/{org}/integrations/telegram': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  // connections and imports: Owner and Admin (spec §10.2, "Collegare account social")
  'GET /api/v1/orgs/{org}/connections': [{ permission: 'accounts.manage', level: 'organization' }],
  'POST /api/v1/orgs/{org}/connections/system-user': [
    { permission: 'accounts.manage', level: 'organization' },
  ],
  'GET /api/v1/orgs/{org}/connections/{connectionId}/importable': [
    { permission: 'accounts.manage', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/connections/{connectionId}/import': [
    { permission: 'accounts.manage', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/connections/{connectionId}/sync': [
    { permission: 'accounts.manage', level: 'organization' },
  ],
  // «Account social»: everyone, each seeing the accounts of their own workspaces (Task 9)
  'GET /api/v1/orgs/{org}/accounts': [{ permission: 'workspace.view', level: 'organization' }],
  // the Meta reminders: Owner and Admin, who can act on them (plan 03 Task 11)
  'GET /api/v1/orgs/{org}/accounts/reminders': [
    { permission: 'accounts.manage', level: 'organization' },
  ],
  // assigning is for Owner and Admin, refused before the workspace is looked at
  'PUT /api/v1/orgs/{org}/workspaces/{id}/accounts/{accountId}': [
    { permission: 'workspace.accounts.assign', level: 'organization' },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/accounts/{accountId}': [
    { permission: 'workspace.accounts.assign', level: 'organization' },
  ],
  // the client's page: «Togli dal cliente», «Sostituisci profilo» (plan 04 Task 6a)
  'POST /api/v1/orgs/{org}/workspaces/{id}/accounts/replace': [
    { permission: 'workspace.accounts.assign', level: 'organization' },
  ],
  // «Sistemali» and the «Annulla» of «Crea N clienti» (spec §14.7)
  'GET /api/v1/orgs/{org}/accounts/without-client': [
    { permission: 'workspace.accounts.assign', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/import-undo': [
    { permission: 'workspace.accounts.assign', level: 'organization' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/profiles': [
    { permission: 'workspace.view', level: 'workspace' },
  ],
  // a stored picture: Owner and Admin every account, the others those of their workspaces (the
  // case's account is put into the case's workspace, where every role of the case has a role;
  // outside it, 404: account-avatar.int.test.ts)
  'GET /api/v1/orgs/{org}/accounts/{accountId}/avatar/{size}': [
    { permission: 'workspace.view', level: 'organization' },
  ],
  // the agency's privacy notice: every member, whatever the role
  'GET /api/v1/orgs/{org}/privacy': [{ permission: 'workspace.view', level: 'organization' }],
  'GET /api/v1/orgs/{org}/members': [{ permission: 'users.manage', level: 'organization' }],
  // the agency's logo: only the Owner changes it (with a reauth); every member sees it
  'POST /api/v1/orgs/{org}/logo': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  'GET /api/v1/orgs/{org}/logo/staging/{stagingId}': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/logo/confirm': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  'DELETE /api/v1/orgs/{org}/logo': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  'GET /api/v1/orgs/{org}/logo/{size}': [{ permission: 'workspace.view', level: 'organization' }],
  // the colour and the footer of the emails (plan 10 Task 2): every member sees them, as the logo
  'GET /api/v1/orgs/{org}/branding': [{ permission: 'workspace.view', level: 'organization' }],
  'PATCH /api/v1/orgs/{org}/branding': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  // users.manage (Owner, Admin) or, inside a workspace, workspace.members.manage
  'POST /api/v1/orgs/{org}/invites': [
    { permission: 'workspace.members.manage', level: 'workspace' },
  ],
  // Owner and Admin: every open invite; a Manager: the ones they sent, in workspaces they manage
  'GET /api/v1/orgs/{org}/invites': [
    { permission: 'workspace.members.manage', level: 'organization' },
  ],
  // the case's invite was sent by the Manager into the case's workspace
  'POST /api/v1/orgs/{org}/invites/{inviteId}/resend': [
    { permission: 'workspace.members.manage', level: 'workspace', sentByManager: true },
  ],
  'DELETE /api/v1/orgs/{org}/invites/{inviteId}': [
    { permission: 'workspace.members.manage', level: 'workspace', sentByManager: true },
  ],
  'POST /api/v1/orgs/{org}/members/{userId}/password-reset-link': [
    { permission: 'users.manage', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/members/{userId}/disable': [
    { permission: 'users.manage', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/members/{userId}/enable': [
    { permission: 'users.manage', level: 'organization' },
  ],
  'PUT /api/v1/orgs/{org}/members/{userId}/role': [
    { permission: 'users.manage', level: 'organization', ownerOnly: true },
  ],
  'POST /api/v1/orgs/{org}/ownership-transfer': [
    { permission: 'users.manage', level: 'organization', ownerOnly: true, signsOutActor: true },
  ],
  'GET /api/v1/orgs/{org}/workspaces': [{ permission: 'workspace.view', level: 'organization' }],
  'POST /api/v1/orgs/{org}/workspaces': [{ permission: 'workspace.create', level: 'organization' }],
  // changing a workspace is for those who create them: Owner and Admin
  'PATCH /api/v1/orgs/{org}/workspaces/{id}': [
    { permission: 'workspace.create', level: 'organization' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/archive': [
    { permission: 'workspace.create', level: 'organization' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/members': [
    { permission: 'workspace.view', level: 'workspace' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/members': [
    { permission: 'workspace.members.manage', level: 'workspace' },
  ],
  'PUT /api/v1/orgs/{org}/workspaces/{id}/members/{userId}': [
    { permission: 'workspace.members.manage', level: 'workspace' },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/members/{userId}': [
    { permission: 'workspace.members.manage', level: 'workspace' },
  ],
  // the library: Editor and above; for a Viewer it does not exist (spec §10.2, plan 04 Task 8)
  'GET /api/v1/orgs/{org}/workspaces/{id}/media': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'PATCH /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  // «Riprova»: the case's file is a `failed` one with its original (PREPARE)
  'POST /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}/retry': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  // the library's folders (plan 04 Task 12): as the files
  'GET /api/v1/orgs/{org}/workspaces/{id}/folders': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/folders': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'PATCH /api/v1/orgs/{org}/workspaces/{id}/folders/{folderId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/folders/{folderId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  // «Chiedi file al cliente» (2.2.7): who may upload into the library
  'POST /api/v1/orgs/{org}/workspaces/{id}/upload-links': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}/file/{variant}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}/copies/{copyId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  // an upload is its person's only: the case's own upload is started by the caller (PREPARE)
  'POST /api/v1/orgs/{org}/workspaces/{id}/uploads': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/uploads': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'PUT /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}/parts/{n}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}/complete': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}': [
    { permission: 'media.upload', level: 'workspace', hiddenWithout: true },
  ],
  // the checks before scheduling (plan 05 Task 2): Editor and above, a read of a draft not saved
  'POST /api/v1/orgs/{org}/workspaces/{id}/post-checks': [
    { permission: 'post.draft', level: 'workspace', hiddenWithout: true, ownIsEnough: true },
  ],
  // the posts (plan 06 Task 4): every member reads them, the Viewer included; a post that is
  // seen but not to be touched is 403. The case's post is a draft of someone else (`target`).
  'GET /api/v1/orgs/{org}/workspaces/{id}/posts': [
    { permission: 'workspace.view', level: 'workspace' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}': [
    { permission: 'workspace.view', level: 'workspace' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts': [
    { permission: 'post.draft', level: 'workspace', ownIsEnough: true },
  ],
  'PATCH /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}': [
    { permission: 'post.manage_others', level: 'workspace', label: 'of another' },
    {
      permission: 'post.draft',
      level: 'workspace',
      ownIsEnough: true,
      prepare: callersDraft,
      label: 'own',
    },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}': [
    // the case's draft has a note: «Elimina per sempre» from «Eliminati»
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: anothersTrashed,
      label: 'of another',
    },
    {
      permission: 'post.draft',
      level: 'workspace',
      ownIsEnough: true,
      prepare: callersDraft,
      label: 'own',
    },
  ],
  // «Eliminati» (plan 09 Task 14): who may delete the post today, its author or who may change
  // anyone's (`deletePost`), for every post of the batch
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/trash': [
    { permission: 'post.manage_others', level: 'workspace', label: 'of another' },
    {
      permission: 'post.draft',
      level: 'workspace',
      ownIsEnough: true,
      prepare: callersBatch(false),
      label: 'own',
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/restore': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: anothersTrashed,
      label: 'of another',
    },
    {
      permission: 'post.draft',
      level: 'workspace',
      ownIsEnough: true,
      prepare: callersBatch(true),
      label: 'own',
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/purge': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: anothersTrashed,
      label: 'of another',
    },
    {
      permission: 'post.draft',
      level: 'workspace',
      ownIsEnough: true,
      prepare: callersBatch(true),
      label: 'own',
    },
  ],
  // the Publisher schedules anyone's post; an Editor, not even their own
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/schedule': [
    { permission: 'post.publish', level: 'workspace', prepare: (ids) => schedulable(ids) },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/publish-now': [
    { permission: 'post.publish', level: 'workspace', prepare: (ids) => schedulable(ids) },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/outcome': [
    { permission: 'workspace.view', level: 'workspace' },
  ],
  // «Aggiorna» of the invitations: whoever reads the outcome asks the worker (plan 09 Task 15)
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/collaborators/refresh': [
    { permission: 'workspace.view', level: 'workspace', prepare: (ids) => withInvitation(ids) },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/unschedule': [
    {
      permission: 'post.publish',
      level: 'workspace',
      prepare: (ids) => schedulable(ids, 'scheduled'),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/cancel': [
    {
      permission: 'post.publish',
      level: 'workspace',
      prepare: (ids) => schedulable(ids, 'scheduled'),
    },
  ],
  // after the worker (plan 07 Task 8, §10.2 «Riprovare pubblicazioni fallite», P5, P6): the
  // case's post is someone else's, so «Riprova» and «Segna come verificato» (`post.retry`, the
  // Publisher on own posts only) take what `post.manage_others` gives: the Manager and above;
  // the Publisher cancels a destination of anyone's post, as the whole post
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/destinations/{accountId}/retry': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: (ids) => withTargetIn(ids, 'failed'),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/destinations/{accountId}/republish': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: (ids) => withTargetIn(ids, 'removed'),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/destinations/{accountId}/verified': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: (ids) => withTargetIn(ids, 'problem'),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/destinations/{accountId}/cancel': [
    {
      permission: 'post.publish',
      level: 'workspace',
      prepare: (ids) => schedulable(ids, 'scheduled'),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/resume': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: (ids) => withTargetIn(ids, 'paused'),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/cancel-paused': [
    {
      permission: 'post.manage_others',
      level: 'workspace',
      prepare: (ids) => withTargetIn(ids, 'paused'),
    },
  ],
  // the content settings of a client (plan 06 Task 7): every member reads them, the Manager
  // and above change them
  ...contentSettingsRules(),
  // the notes of a post: an Editor notes anyone's post, takes off only their own
  'GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/notes': [
    { permission: 'workspace.view', level: 'workspace' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/notes': [
    { permission: 'post.draft', level: 'workspace', ownIsEnough: true },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/notes/{noteId}': [
    { permission: 'post.manage_others', level: 'workspace', label: 'of another' },
    {
      permission: 'post.draft',
      level: 'workspace',
      ownIsEnough: true,
      prepare: callersNote,
      label: 'own',
    },
  ],
  // «Oggi» (redesign R3): every member, each across the clients they see; narrowed to one
  // client, who does not see it gets 404
  'GET /api/v1/orgs/{org}/agenda': [
    { permission: 'workspace.view', level: 'organization' },
    { permission: 'workspace.view', level: 'workspace', query: true, hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/agenda/drafts': [
    { permission: 'workspace.view', level: 'organization' },
    { permission: 'workspace.view', level: 'workspace', query: true, hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/agenda/issues': [
    { permission: 'workspace.view', level: 'organization' },
    { permission: 'workspace.view', level: 'workspace', query: true, hiddenWithout: true },
  ],
  // the editorial plan (plan 09 Task 6, spec §10.2): every member who sees the client reads it,
  // Publisher and above write it, Editor and above prepare a post from it
  'GET /api/v1/orgs/{org}/plan': [{ permission: 'plan.view', level: 'workspace', query: true }],
  'POST /api/v1/orgs/{org}/plan': [{ permission: 'plan.edit', level: 'workspace' }],
  'PATCH /api/v1/orgs/{org}/plan/{itemId}': [{ permission: 'plan.edit', level: 'workspace' }],
  'DELETE /api/v1/orgs/{org}/plan/{itemId}': [{ permission: 'plan.edit', level: 'workspace' }],
  'POST /api/v1/orgs/{org}/plan/{itemId}/prepare': [
    { permission: 'plan.prepare', level: 'workspace' },
  ],
  // the client's links (plan 10 Task 4, §10.2 «Creare e revocare link cliente»): Manager and
  // above; who sees the client without it is refused, not left in the dark
  'GET /api/v1/orgs/{org}/workspaces/{id}/share-links': [
    { permission: 'share_link.manage', level: 'workspace' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/share-links': [
    { permission: 'share_link.manage', level: 'workspace' },
  ],
  'PATCH /api/v1/orgs/{org}/workspaces/{id}/share-links/{linkId}': [
    { permission: 'share_link.manage', level: 'workspace' },
  ],
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/share-links/{linkId}': [
    { permission: 'share_link.manage', level: 'workspace' },
  ],
  // the statistics (plan 12b): who sees the client reads them and asks «Aggiorna»; the report's
  // choices are the Manager's and the Publisher's, the link's whoever manages the links
  'GET /api/v1/orgs/{org}/workspaces/{id}/insights': [
    { permission: 'insights.read', level: 'workspace' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/insights/refresh': [
    { permission: 'insights.read', level: 'workspace' },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/insights/posts/{statsId}/refresh': [
    { permission: 'insights.read', level: 'workspace' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/insights/posts/{statsId}/thumbnail': [
    { permission: 'insights.read', level: 'workspace', prepare: (ids) => withThumbnail(ids) },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/insights': [
    { permission: 'insights.read', level: 'workspace' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/insights/settings': [
    { permission: 'insights.read', level: 'workspace' },
  ],
  'PUT /api/v1/orgs/{org}/workspaces/{id}/insights/settings': [
    { permission: 'insights.report.manage', level: 'workspace' },
  ],
  'PUT /api/v1/orgs/{org}/workspaces/{id}/insights/link': [
    { permission: 'share_link.manage', level: 'workspace' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/insights/export.csv': [
    { permission: 'insights.read', level: 'workspace' },
  ],
  // the agents (plan 10 Task M2): every member sees their own, who manages the users sees and
  // revokes everyone's (another's is not found for the others), only the Owner sets the rules
  'GET /api/v1/orgs/{org}/agents': [{ permission: 'workspace.view', level: 'organization' }],
  'DELETE /api/v1/orgs/{org}/agents/{agentId}': [
    { permission: 'users.manage', level: 'organization', hiddenWithout: true },
  ],
  'PATCH /api/v1/orgs/{org}/agents/settings': [
    { permission: 'organization.settings.manage', level: 'organization' },
  ],
  // the content a post comes from, for the editor (Task 7): as the plan, every member
  'GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/plan': [
    { permission: 'plan.view', level: 'workspace' },
  ],
  // programming in bulk (plan 09 Task 10, §10.2 «da Publisher»): an import is read and undone
  // only by who started it, so for a role that cannot start one it does not exist (404)
  'POST /api/v1/orgs/{org}/workspaces/{id}/bulk-imports': [
    { permission: 'post.publish', level: 'workspace' },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/bulk-imports/{importId}': [
    {
      permission: 'post.publish',
      level: 'workspace',
      hiddenWithout: true,
      prepare: (ids, cookie) => callersImport(ids, cookie, false),
    },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/bulk-imports/{importId}/undo': [
    {
      permission: 'post.publish',
      level: 'workspace',
      hiddenWithout: true,
      prepare: (ids, cookie) => callersImport(ids, cookie, true),
    },
  ],
  // «Duplica» (Scelta 9): new drafts of the caller, from any post the caller sees; who cannot
  // write in the client does not learn the post is there (404, plan 09 Task 10)
  'POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/duplicate': [
    { permission: 'post.draft', level: 'workspace', ownIsEnough: true, hiddenWithout: true },
  ],
  // the calendar (plan 09 Task 2): every member, each across the clients they see; narrowed to
  // one client, who does not see it gets 404. «Elimina le bozze vuote» deletes only what the
  // person may delete: a member with none gets `deleted: 0`
  'GET /api/v1/orgs/{org}/calendar': [
    { permission: 'workspace.view', level: 'organization' },
    { permission: 'workspace.view', level: 'workspace', query: true, hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/calendar/drafts': [
    { permission: 'workspace.view', level: 'organization' },
    { permission: 'workspace.view', level: 'workspace', query: true, hiddenWithout: true },
  ],
  'POST /api/v1/orgs/{org}/calendar/drafts/delete-empty': [
    { permission: 'workspace.view', level: 'workspace', hiddenWithout: true },
  ],
  // Instagram's grid (plan 09 Task 12): whoever sees the client, Viewer included; who does not
  // see it, or an account not of the client, gets 404. The swap moves the scheduled posts of
  // others as a move in the calendar does (P7): the publishing and the posts of others
  'GET /api/v1/orgs/{org}/workspaces/{id}/calendar/grid/{accountId}': [
    { permission: 'workspace.view', level: 'workspace', prepare: (ids) => gridAccount(ids) },
  ],
  'GET /api/v1/orgs/{org}/workspaces/{id}/calendar/grid/{accountId}/pictures/{picture}': [
    { permission: 'workspace.view', level: 'workspace', prepare: (ids) => gridPicture(ids) },
  ],
  'POST /api/v1/orgs/{org}/workspaces/{id}/calendar/grid/swap': [
    { permission: 'post.manage_others', level: 'workspace', prepare: (ids) => twoScheduled(ids) },
  ],
  'GET /api/v1/orgs/{org}/agenda/clients': [
    { permission: 'workspace.view', level: 'organization' },
  ],
  // «Libreria» of «Tutti i clienti» (redesign R6): every member, each with the clients whose
  // library they use; narrowed to one client, who does not use its library gets 404
  'GET /api/v1/orgs/{org}/media': [
    { permission: 'workspace.view', level: 'organization' },
    { permission: 'media.upload', level: 'workspace', query: true, hiddenWithout: true },
  ],
  'GET /api/v1/orgs/{org}/audit-log': [
    { permission: 'audit.view_all', level: 'organization' },
    { permission: 'audit.view_workspace', level: 'workspace', query: true },
  ],
}

const orgRoutes = apiRoutes.filter((r) => r.scope === 'organization')

/** A logo preview of the agency, uploaded by its Owner. */
async function logoPreview(org: string): Promise<string> {
  const r = await fx.env.call('POST', `/api/v1/orgs/${org}/logo`, uploadForm(), {
    cookie: fx.cookies.owner,
  })
  expect(r.status, await r.clone().text()).toBe(200)
  return ((await r.json()) as { stagingId: string }).stagingId
}

/** The case's account with a stored picture, assigned to the case's workspace. */
async function accountPicture(accountId: string, workspaceId: string): Promise<void> {
  const { rows } = await fx.env.admin.pool.query<{ organization_id: string }>(
    'select organization_id from social_accounts where id = $1',
    [accountId],
  )
  const organizationId = rows[0]?.organization_id ?? ''
  const key = `org/${organizationId}/accounts/${accountId}/avatar/${randomBytes(32).toString('hex')}`
  const storage = createLocalDiskStorage({ root: fx.env.web.mediaRoot })
  for (const file of [`${key}.webp`, `${key}-64.webp`])
    await storage.put(file, Buffer.from('RIFF0000WEBPVP8 '), { contentType: 'image/webp' })
  await fx.env.admin.pool.query('update social_accounts set avatar_key = $2 where id = $1', [
    accountId,
    key,
  ])
  await fx.env.admin.pool.query(
    'insert into workspace_accounts (organization_id, workspace_id, account_id) values ($1, $2, $3)',
    [organizationId, workspaceId, accountId],
  )
}

/** A file of the case's workspace that failed for its time, with its original: one to retry. */
async function failedMedia(ids: SampleIds): Promise<string> {
  const { rowCount } = await fx.env.admin.pool.query(
    `update media set status = 'failed', failure = '{"code":"timeout"}' where id = $1`,
    [ids.media],
  )
  if (rowCount !== 1) throw new Error('the case has no file')
  return ids.media
}

/**
 * Routes whose success needs something there first: the logo's preview, or the logo itself.
 * They run for every role, so a refusal is measured on the same request as the success.
 */
/**
 * An upload of the caller into the case's workspace, with its piece sent if asked. Who may not
 * upload there gets the Owner's upload of the case, which does not exist for them either.
 */
async function ownUpload(
  ids: SampleIds,
  cookie: string,
  opts: { withPiece?: boolean } = {},
): Promise<{ values: Record<string, string>; headers: Record<string, string> }> {
  const at = `/api/v1/orgs/${ids.org}/workspaces/${ids.workspace}/uploads`
  const started = await fx.env.call('POST', at, sampleUploadStart(), { cookie })
  if (started.status !== 200) return { values: {}, headers: SAMPLE_PART_HEADERS }
  const { id } = (await started.json()) as { id: string }
  if (opts.withPiece) {
    const sent = await fx.env.call('PUT', `${at}/${id}/parts/1`, SAMPLE_PART, {
      cookie,
      headers: SAMPLE_PART_HEADERS,
    })
    expect(sent.status, await sent.clone().text()).toBe(200)
  }
  return { values: { uploadId: id }, headers: SAMPLE_PART_HEADERS }
}

const PREPARE: Record<string, Prepare> = {
  // a group takes only the client's accounts: the case's account goes into the case's client
  'POST /api/v1/orgs/{org}/workspaces/{id}/account-groups': async (ids) => {
    await fx.env.admin.pool.query(
      `insert into workspace_accounts (organization_id, workspace_id, account_id)
       select organization_id, $2, id from social_accounts where id = $1`,
      [ids.account, ids.workspace],
    )
    return {}
  },
  'GET /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}': (ids, cookie) =>
    ownUpload(ids, cookie),
  'PUT /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}/parts/{n}': (ids, cookie) =>
    ownUpload(ids, cookie),
  'POST /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}/complete': (ids, cookie) =>
    ownUpload(ids, cookie, { withPiece: true }),
  'DELETE /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}': (ids, cookie) =>
    ownUpload(ids, cookie),
  'POST /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}/retry': async (ids) => ({
    values: { mediaId: await failedMedia(ids) },
  }),
  'GET /api/v1/orgs/{org}/logo/staging/{stagingId}': async (ids) => ({
    values: { stagingId: await logoPreview(ids.org) },
  }),
  'POST /api/v1/orgs/{org}/logo/confirm': async (ids) => ({
    body: { stagingId: await logoPreview(ids.org) },
  }),
  'GET /api/v1/orgs/{org}/accounts/{accountId}/avatar/{size}': async (ids) => {
    await accountPicture(ids.account, ids.workspace)
    return {}
  },
  // «Annulla» takes back only the caller's own recent import: an empty one measures the permission
  'POST /api/v1/orgs/{org}/workspaces/import-undo': () =>
    Promise.resolve({ body: { workspaceIds: [], assignments: [] } }),
  'GET /api/v1/orgs/{org}/logo/{size}': async (ids) => {
    const confirmed = await fx.env.call(
      'POST',
      `/api/v1/orgs/${ids.org}/logo/confirm`,
      { stagingId: await logoPreview(ids.org) },
      { cookie: fx.cookies.owner },
    )
    expect(confirmed.status, await confirmed.clone().text()).toBe(200)
    return {}
  },
}

/** Members hold their role in w1 only; w2 is a workspace of the agency where they have none. */
type Where = 'w1' | 'w2' | null

function expectedStatus(rule: Rule, role: ActorRole, where: Where): number {
  const cell = MATRIX[rule.permission][role]
  if (cell === 'own' && !rule.ownIsEnough)
    throw new Error(`${rule.permission}: "own" needs a resource of the actor`)
  const seesEveryWorkspace = role === 'owner' || role === 'admin'
  if (rule.level === 'workspace' && where === 'w2' && !seesEveryWorkspace) return 404
  if (rule.sentByManager && !seesEveryWorkspace && role !== 'manager') return 404
  if (cell && (!rule.ownerOnly || role === 'owner')) return 200
  return rule.hiddenWithout ? 404 : 403
}

interface AccessCase {
  role: ActorRole
  method: ApiContract['method']
  path: string
  key: string
  rule: Rule
  where: Where
  status: number
}

const accessCases: AccessCase[] = orgRoutes.flatMap((route) =>
  (RULES[routeKey(route)] ?? []).flatMap((rule) =>
    (rule.query || namesWorkspace(route) ? (['w1', 'w2'] as const) : [null]).flatMap((where) =>
      ACTOR_ROLES.map((role) => ({
        role,
        method: route.method,
        path:
          route.path +
          (rule.query ? ' ?query' : '') +
          (rule.label === undefined ? '' : ` (${rule.label})`),
        key: routeKey(route),
        rule,
        where,
        status: expectedStatus(rule, role, where),
      })),
    ),
  ),
)

test('every agency route has an access rule, and every rule a route', () => {
  expect(orgRoutes.map(routeKey).filter((key) => !(key in RULES))).toEqual([])
  expect(Object.keys(RULES).filter((key) => !orgRoutes.some((r) => routeKey(r) === key))).toEqual(
    [],
  )
})

/** The code that goes with a refusal: a permission (403) or something not there (404). */
const CODE_OF: Record<number, string> = { 403: 'FORBIDDEN', 404: 'NOT_FOUND' }

test.each(accessCases)('$role $method $path ($where) → $status', async (c) => {
  const route = routeByKey(c.key)
  let cookie = fx.cookies[c.role]
  let ids = await fx.caseIds({ agency: 'a', actorsInWorkspace: c.where !== 'w2' })
  if (c.rule.signsOutActor && c.status === 200) {
    if (c.role !== 'owner') throw new Error('an agency of its own has only an Owner')
    ;({ cookie, ids } = await fx.throwawayAgency())
  }
  const query = c.rule.query ? sampleQuery(route, ids) : undefined
  if (c.rule.query && query === undefined) throw new Error(`no sample query for ${c.key}`)
  const prepared = (await (c.rule.prepare ?? PREPARE[c.key])?.(ids, cookie)) ?? {}
  const path =
    fill(route.path, { ...pathValues(ids), ...prepared.values }) +
    (query === undefined ? '' : `?${query}`)
  const body = 'body' in prepared ? prepared.body : sampleBody(route, ids)
  const r = await fx.env.call(route.method, path, body, {
    cookie,
    ...(prepared.headers && { headers: prepared.headers }),
  })
  const text = await r.text()
  expect(r.status, text).toBe(c.status)
  const code = CODE_OF[c.status]
  if (code !== undefined) expect((JSON.parse(text) as ErrorJson).error.code, text).toBe(code)
  expect(secretsIn(text)).toEqual([])
  expect(text).not.toContain(META_MOCK.app.secret)
})

test('an Admin invite: only the Owner sends it again (with a reauth) or cancels it', async () => {
  const route = (key: string) => routeByKey(key)
  const resend = route('POST /api/v1/orgs/{org}/invites/{inviteId}/resend')
  const revoke = route('DELETE /api/v1/orgs/{org}/invites/{inviteId}')
  const ids = await fx.caseIds({ agency: 'a', actorsInWorkspace: true })
  const invite = await fx.adminInvite(ids.workspace)
  const at = (r: ApiContract) => fill(r.path, { ...pathValues(ids), inviteId: invite })
  for (const role of ['admin', 'manager'] as const)
    for (const r of [resend, revoke]) {
      const answer = await fx.env.call(r.method, at(r), undefined, { cookie: fx.cookies[role] })
      expect(answer.status, `${role} ${r.method}`).toBe(role === 'admin' ? 403 : 404)
    }
  const ok = await fx.env.call(resend.method, at(resend), undefined, { cookie: fx.cookies.owner })
  expect(ok.status, await ok.text()).toBe(200)
  // cancelling takes access away: no reauth needed
  await fx.env.admin.pool.query('update sessions set reauthenticated_at = null')
  const gone = await fx.env.call(revoke.method, at(revoke), undefined, { cookie: fx.cookies.owner })
  expect(gone.status, await gone.text()).toBe(200)
})

test.each(apiRoutes.filter((r) => r.auth !== 'public'))(
  'without a session $method $path → 401',
  async (route) => {
    const ids = await fx.caseIds({ agency: 'a', actorsInWorkspace: true })
    const path = fill(route.path, { ...pathValues(ids), token: 'link-qualsiasi' })
    expect((await fx.env.call(route.method, path, sampleBody(route, ids))).status).toBe(401)
  },
)

// ---------------------------------------------------------------------------------------------
// Activity log: what `AuditItem.data` may hold, action by action, down to the nested keys
// (`a.b`, `list[].key`). A key not listed, or a value that looks like an email, an address or a
// token, fails; so does an action without a list. The test runs the actions itself, then reads
// every row of the table (agency, personal and platform entries).

const LIMITS = ['workspaces', 'social_accounts', 'users', 'storage_bytes', 'posts_per_day']

const AUDIT_DATA_KEYS: Readonly<Record<AuditAction, readonly string[]>> = {
  'auth.login': ['method', 'device', 'previousSessionId'],
  'auth.login_failed': [],
  'auth.second_factor_failed': [],
  'auth.logout': [],
  'auth.password_changed': [],
  'auth.password_reset': [],
  'auth.email_change_requested': [],
  'auth.email_changed': [],
  'auth.totp_enabled': [],
  'auth.totp_disabled': [],
  'auth.backup_codes_regenerated': [],
  'auth.passkey_added': [],
  'auth.passkey_removed': [],
  'auth.reauthenticated': ['method'],
  'auth.new_device': ['device'],
  'auth.security_lock': ['sessionsClosed', 'tokensRevoked', 'invitesRevoked', 'agentsEnded'],
  'auth.security_lock_notified': ['recipients'],
  'auth.recovery_link_sent': ['channel', 'reissued'],
  'session.revoked': ['count'],
  'user.invited': ['orgRole', 'memberships[].workspaceId', 'memberships[].role'],
  'user.invite_resent': [],
  'user.invite_revoked': ['reason'],
  'user.activated': ['purpose', 'role'],
  'user.disabled': ['scope', 'sessionsClosed', 'agentsEnded'],
  'user.identity_verified': ['method'],
  'user.enabled': [
    'scope',
    'sessionsClosed',
    'passwordCleared',
    'resetLinkIssued',
    'passkeysRemoved',
    'totpRemoved',
  ],
  'user.access_reset': ['sessionsClosed', 'passwordCleared', 'passkeysRemoved', 'totpRemoved'],
  'user.role_changed': ['from', 'to'],
  'user.password_reset_link': [],
  'user.profile_updated': [],
  'user.avatar_changed': ['removed'],
  'user.data_exported': [],
  'user.anonymized': [],
  'user.anonymization_scheduled': [],
  'user.anonymization_skipped': [],
  'organization.created': ['ownerId', 'inviteId'],
  'organization.suspended': [],
  'organization.reactivated': [],
  'organization.limits_changed': LIMITS.map((k) => `limits.${k}`),
  'organization.settings_changed': ['fields[]', 'require2fa.from', 'require2fa.to'],
  'organization.logo_changed': ['removed'],
  // the names of the fields only: never the colour or the footer's text
  'organization.branding_changed': ['fields[]'],
  'organization.ownership_transferred': ['from', 'to'],
  'workspace.created': [],
  'workspace.renamed': [],
  'workspace.settings_changed': ['change'],
  'workspace.archived': [],
  'member.added': ['role'],
  'member.role_changed': ['from', 'to'],
  'member.removed': ['role'],
  // names of the fields only: never a value, never the password
  'platform.mail_settings_changed': ['fields[]'],
  'platform.mail_test_sent': ['ok', 'kind'],
  // the bot's name, never its token
  'platform.telegram_bot_changed': ['botUsername'],
  'platform.telegram_bot_removed': ['botUsername'],
  // that it changed: never the address of the watch
  'platform.external_watch_changed': [],
  'platform.external_watch_removed': [],
  'platform.backup_requested': [],
  'platform.encryption_key_rotated': [
    'version',
    'organizationKeys',
    'platformSecrets',
    'unreadable',
  ],
  // names of the fields only: never the App Secret, not even the App ID
  'integration.meta_changed': ['fields[]'],
  'integration.meta_tested': ['ok', 'result'],
  'integration.telegram_changed': ['botUsername'],
  'integration.telegram_removed': ['botUsername'],
  // the kind only: never the token, nor the Meta user it belongs to
  'connection.created': ['kind'],
  'connection.token_replaced': ['kind'],
  'accounts.imported': ['count'],
  'account.assigned': [],
  'account.unassigned': [],
  'media.deleted': [],
  'media.retried': [],
  'post.created': [],
  'post.updated': [],
  'post.scheduled': ['scheduledAt'],
  'post.unscheduled': [],
  'post.cancelled': [],
  // the night's clean-up says why (plan 09 Task 14)
  'post.deleted': ['reason'],
  'post.trashed': ['reason'],
  'post.restored': [],
  'post.retried': ['accountId', 'from'],
  'post.republished': ['accountId'],
  'post.verified_manually': ['accountId'],
  'post.target_cancelled': ['accountId'],
  'post.resumed': ['scheduledAt'],
  'post.published_now': [],
  'post.target_failed': ['accountId', 'code'],
  'post.target_removed': ['accountId'],
  // the client's links (plan 10 Task 4): names of the fields only, never the token or password
  'share_link.created': [],
  'share_link.updated': ['fields[]'],
  'share_link.password_changed': ['removed'],
  'share_link.revoked': [],
  'insights.link_changed': ['enabled', 'accounts', 'sections[]'],
  // the agents (plan 10 Task M2): the client's name and address, never a token
  'agent.connected': ['client', 'host', 'scopes[]', 'again'],
  'agent.revoked': ['client', 'userId', 'reason'],
  'organization.agents_changed': [
    'enabled.from',
    'enabled.to',
    'maxScope.from',
    'maxScope.to',
    'dailyPostLimit.from',
    'dailyPostLimit.to',
  ],
  // personal tokens (plan 10 Task M9): the name, never the token
  'api_token.created': ['name', 'scopes[]', 'expiresAt'],
  'api_token.revoked': ['name', 'userId', 'reason'],
}

/**
 * Not produced in this stage: account pages (Task 23+), second factor setup in the browser,
 * profile, export and anonymization. Their entries are written without data, or with the keys
 * listed above.
 */
const NOT_EXERCISED: readonly AuditAction[] = [
  'auth.second_factor_failed',
  'auth.password_changed',
  'auth.password_reset',
  'auth.email_change_requested',
  'auth.email_changed',
  'auth.totp_enabled',
  'auth.totp_disabled',
  'auth.backup_codes_regenerated',
  'auth.passkey_added',
  'auth.passkey_removed',
  'user.profile_updated',
  'user.avatar_changed',
  'user.data_exported',
  'user.anonymized',
  'user.anonymization_scheduled',
  'user.anonymization_skipped',
  // from the CLI only (recover-user): its data is checked in platform.int.test.ts
  'user.access_reset',
  // from the worker only: checked with the publishing steps (apps/worker target-steps.int.test.ts)
  'post.target_failed',
  // the same, checked in target-outcome.int.test.ts
  'post.target_removed',
  // at the consent, after the OAuth round: checked in infrastructure agents.int.test.ts
  'agent.connected',
  // from the CLI only (rotate-encryption-key): checked in apps/worker cli.int.test.ts
  'platform.encryption_key_rotated',
]

/** `a`, `a.b`, `a[].b`; an empty list stands as `a[]`. */
function keyPaths(value: unknown, prefix: string): string[] {
  if (Array.isArray(value))
    return value.length === 0 ? [`${prefix}[]`] : value.flatMap((v) => keyPaths(v, `${prefix}[]`))
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
    if (entries.length === 0) return [prefix]
    return entries.flatMap(([k, v]) => keyPaths(v, `${prefix}.${k}`))
  }
  return [prefix]
}

const dataPaths = (data: Record<string, unknown>) =>
  Object.entries(data).flatMap(([k, v]) => keyPaths(v, k))

function pathAllowed(path: string, allowed: readonly string[]): boolean {
  return (
    allowed.includes(path) ||
    // an empty list or object under a listed path
    allowed.some((a) => a.startsWith(`${path}.`) || a.startsWith(`${path}[`))
  )
}

/** Values that name a field, never hold it: the App Secret changed, not what it is. */
const FIELD_NAMES: Readonly<Record<string, readonly string[]>> = {
  'integration.meta_changed': ['appSecret'],
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOOKS_SECRET = [
  /[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i, // email
  /\b\d{1,3}(\.\d{1,3}){3}\b/, // IPv4
  /\b[0-9a-f]{1,4}(:[0-9a-f]{0,4}){2,7}\b/i, // IPv6
  /\$argon2|secret|token_hash|key_enc/i,
]

/** Strings that are neither ids nor words: a token or a hash would look like this. */
function looksLikeToken(value: string): boolean {
  if (UUID.test(value)) return false
  return value.length >= 20 && /^[A-Za-z0-9_+/=.-]+$/.test(value) && /\d/.test(value)
}

function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([k, v]) => [k, ...stringsIn(v)])
  return []
}

/** Runs every action the panel, the sign-in and the platform can produce in this stage. */
async function produceEveryAction() {
  const { env } = fx
  const { cookie, ids } = await fx.throwawayAgency()
  const org = `/api/v1/orgs/${ids.org}`
  const ok = async (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) => {
    await fx.refreshReauth()
    const r = await env.call(method, path, body, { cookie })
    const text = await r.text()
    expect(r.status, `${method} ${path}: ${text}`).toBe(200)
    expect(secretsIn(text)).toEqual([])
    return text
  }
  // agency actions, through the routes
  await ok('PATCH', `${org}/settings`, { name: 'Agenzia del registro', require2fa: 'all' })
  // only the fake Graph API answers (META_MODE=mock)
  await ok('PUT', `${org}/integrations/meta`, {
    appId: META_MOCK.app.id,
    appSecret: META_MOCK.app.secret,
  })
  await ok('POST', `${org}/integrations/meta/test`)
  // only the fake Bot API answers (TELEGRAM_API_URL)
  await ok('PUT', `${org}/integrations/telegram`, { token: TELEGRAM_MOCK.bots.agency.token })
  await ok('DELETE', `${org}/integrations/telegram`)
  const preview = JSON.parse(await ok('POST', `${org}/logo`, uploadForm())) as { stagingId: string }
  await ok('POST', `${org}/logo/confirm`, { stagingId: preview.stagingId })
  await ok('DELETE', `${org}/logo`)
  // the throwaway agency has its system user already: the same one again replaces the token
  await ok('POST', `${org}/connections/system-user`, { token: META_MOCK.tokens.systemUser })
  await ok('POST', `${org}/connections/${ids.connection}/import`, {
    externalIds: [META_MOCK.pages.withInstagram],
  })
  await ok('PUT', `${org}/workspaces/${ids.workspace}/accounts/${ids.account}`)
  // a post through its life: created, scheduled, back to draft, scheduled, cancelled, deleted
  await env.admin.pool.query('delete from workspace_accounts where account_id = $1', [ids.account])
  await schedulable(ids)
  const posts = `${org}/workspaces/${ids.workspace}/posts`
  const ownDraft = JSON.parse(await ok('POST', posts, { type: 'photo' })) as { id: string }
  await ok('DELETE', `${posts}/${ownDraft.id}`)
  // «Pubblica subito» (plan 07 Task 9): a draft like the case's post, out at once
  const { rows: like } = await env.admin.pool.query<{ type: string; caption: string }>(
    'select type, caption from posts where id = $1',
    [ids.post],
  )
  const now = JSON.parse(
    await ok('POST', posts, {
      type: like[0]?.type,
      mediaIds: [ids.media],
      caption: { common: like[0]?.caption ?? '' },
      destinations: [{ accountId: ids.account }],
    }),
  ) as { id: string; version: number }
  await ok('POST', `${posts}/${now.id}/publish-now`, { version: now.version })
  // gone, as if never: it holds the file the case deletes below
  await env.admin.pool.query('delete from posts where id = $1', [now.id])
  await ok('POST', `${posts}/${ids.post}/schedule`, { version: 1 })
  await ok('PATCH', `${posts}/${ids.post}`, {
    version: 2,
    caption: { common: 'Il pane di domani' },
  })
  await ok('POST', `${posts}/${ids.post}/unschedule`, { version: 3 })
  await ok('POST', `${posts}/${ids.post}/schedule`, { version: 4 })
  // after the worker (plan 07 Task 8): the destination where a step left it, then the panel
  const destination = `${posts}/${ids.post}/destinations/${ids.account}`
  const leave = (status: string) =>
    env.admin.pool.query(
      `update post_targets set status = $2,
              external_post_id = case when $2 = 'problem' then '17890000000000002' end
        where post_id = $1`,
      [ids.post, status],
    )
  await leave('failed')
  await ok('POST', `${destination}/retry`)
  await leave('removed')
  await ok('POST', `${destination}/republish`)
  await leave('problem')
  await ok('POST', `${destination}/verified`)
  await leave('scheduled')
  // «Annulla» of a destination is an edit of the post: its version goes up
  await ok('POST', `${destination}/cancel`)
  await leave('paused')
  await ok('POST', `${posts}/${ids.post}/resume`, { version: 6 })
  await ok('POST', `${posts}/${ids.post}/cancel`, { version: 7 })
  // «Eliminati» (plan 09 Task 14): there, back, there again, then for good
  await ok('POST', `${posts}/trash`, { postIds: [ids.post] })
  await ok('POST', `${posts}/restore`, { postIds: [ids.post] })
  await ok('POST', `${posts}/trash`, { postIds: [ids.post] })
  await ok('DELETE', `${posts}/${ids.post}`)
  await ok('DELETE', `${org}/workspaces/${ids.workspace}/accounts/${ids.account}`)
  await ok('DELETE', `${org}/workspaces/${ids.workspace}/media/${ids.media}`)
  // a link for the client (plan 10 Task 4): created, renamed with a password, revoked
  const links = `${org}/workspaces/${ids.workspace}/share-links`
  const link = JSON.parse(await ok('POST', links, { label: 'Per il registro' })) as { id: string }
  await ok('PATCH', `${links}/${link.id}`, { label: 'Per Marco', password: 'una password' })
  await ok('DELETE', `${links}/${link.id}`)
  // the statistics in the client's link (plan 12b): turned on, by profile and section
  await ok('PUT', `${org}/workspaces/${ids.workspace}/insights/link`, {
    enabled: true,
    accounts: [],
    sections: ['numbers', 'best'],
  })
  // the agents (plan 10 Task M2): the rules changed, the case's agent revoked
  await ok('PATCH', `${org}/agents/settings`, {
    enabled: true,
    maxScope: 'publish',
    dailyPostLimit: 50,
  })
  await ok('DELETE', `${org}/agents/${ids.agent}`)
  // a personal token (plan 10 Task M9): made, then revoked; its answer holds the token once
  const mine = (await (
    await env.call('GET', '/api/v1/me/api-tokens', undefined, { cookie })
  ).json()) as { agencies: { id: string; slug: string }[] }
  await fx.refreshReauth()
  const made = await env.call(
    'POST',
    '/api/v1/me/api-tokens',
    {
      organizationId: mine.agencies.find((a) => a.slug === ids.org)?.id,
      name: 'Registro',
      scopes: ['read'],
      expiresInDays: 7,
    },
    { cookie },
  )
  expect(made.status, await made.clone().text()).toBe(200)
  const { item } = (await made.json()) as { item: { id: string } }
  await ok('DELETE', `/api/v1/me/api-tokens/${item.id}`)
  await ok('POST', `${org}/invites`, {
    email: `registro-${randomUUID().slice(0, 8)}@example.test`,
    orgRole: 'member',
    memberships: [{ workspaceId: ids.workspace, role: 'viewer' }],
  })
  await ok('POST', `${org}/invites/${ids.invite}/resend`)
  await ok('DELETE', `${org}/invites/${ids.invite}`)
  await ok('POST', `${org}/members/${ids.target}/password-reset-link`)
  await ok('POST', `${org}/members/${ids.target}/disable`)
  await ok('POST', `${org}/members/${ids.target}/enable`)
  await ok('PUT', `${org}/members/${ids.newcomer}/role`, { role: 'admin' })
  const created = JSON.parse(
    await ok('POST', `${org}/workspaces`, { name: 'Spazio del registro' }),
  ) as { id: string }
  await ok('PATCH', `${org}/workspaces/${created.id}`, { name: 'Spazio rinominato' })
  await ok('PATCH', `${org}/workspaces/${created.id}`, { defaultPostTime: '18:30' })
  const members = `${org}/workspaces/${created.id}/members`
  await ok('POST', members, { userId: ids.target, role: 'viewer' })
  await ok('PUT', `${members}/${ids.target}`, { role: 'editor' })
  await ok('DELETE', `${members}/${ids.target}`)
  await ok('POST', `${org}/workspaces/${created.id}/archive`)
  // a real reauth, then the hand-over (it signs the Owner out)
  await env.reauth(cookie)
  await ok('POST', `${org}/ownership-transfer`, { userId: ids.admin })

  // activation, sign-in events and the person's own sessions
  const token = await fx.openLink()
  const activated = await env.call('POST', `/api/v1/links/${encodeURIComponent(token)}/activate`, {
    name: 'Persona Registro',
    password: PASSWORD,
  })
  expect(activated.status).toBe(200)
  const person = await env.person(fx.a.id, 'member')
  const failed = await env.call('POST', '/api/auth/sign-in/email', {
    email: person.email,
    password: 'parola-sbagliata-del-tutto',
  })
  expect(failed.status).toBe(401)
  const first = await env.signIn(person)
  // a second sign-in without the device cookie is a new device
  const second = await env.signIn(person)
  expect((await env.call('POST', '/api/auth/sign-out', {}, { cookie: second })).status).toBe(200)
  const { rows } = await env.admin.pool.query<{ id: string }>(
    'select id from sessions where user_id = $1',
    [person.userId],
  )
  const third = await env.signIn(person)
  expect(
    (
      await env.call('DELETE', `/api/v1/me/sessions/${rows[0]?.id ?? ''}`, undefined, {
        cookie: first,
      })
    ).status,
  ).toBe(200)
  expect(
    (await env.call('DELETE', '/api/v1/me/sessions', undefined, { cookie: third })).status,
  ).toBe(200)

  // the platform's actions, through its use cases (its routes come with a later stage)
  const handle = createDb(env.tdb.runtimeUrl, { max: 2, applicationName: 'matrix-platform' })
  try {
    const uow = createUnitOfWork({
      db: handle.db,
      ids: uuidV7Generator,
      logger: createLogger({ service: 'web', level: 'error' }),
    })
    const queued: { name: string; data: unknown }[] = []
    const queue: JobQueue = {
      send(name, data) {
        queued.push({ name, data })
        return Promise.resolve(null)
      },
      work: () => Promise.reject(new Error('not used')),
      ping: () => Promise.resolve(),
      stop: () => Promise.resolve(),
    }
    const mailer = createMemoryMailer()
    const platform = {
      uow,
      clock: systemClock,
      ids: uuidV7Generator,
      tokens: createTokenService(),
      keyRing: createKeyRing({ platformKey: randomBytes(32), clock: systemClock }),
      config: { panelUrl: 'https://pannello.example.ts.net' },
      queue,
      mailer,
      signedTokens: createSignedTokens(randomBytes(32)),
    }
    const actor = SYSTEM_PLATFORM_ACTOR
    const newOrg = await createOrganization(platform, actor, {
      name: 'Agenzia della piattaforma',
      ownerEmail: `titolare-${randomUUID().slice(0, 8)}@example.test`,
    })
    await createOrganization(platform, actor, {
      name: 'Agenzia di chi c’è già',
      ownerEmail: person.email,
    })
    await setOrganizationLimits(platform, actor, newOrg.organizationId, { workspaces: 3, users: 9 })
    await suspendOrganization(platform, actor, newOrg.organizationId)
    await reactivateOrganization(platform, actor, newOrg.organizationId)
    await disableUserEverywhere(platform, actor, person.userId)
    await enableUserEverywhere(platform, actor, person.userId)
    const locked = await env.person(fx.a.id, 'member')
    await env.signIn(locked)
    const signed = createSignedTokens(randomBytes(32))
    await lockAccountFromSecurityEmail(
      { uow, tokens: signed, clock: systemClock, queue },
      {
        token: signed.sign('security_lock', {
          userId: locked.userId,
          issuedAt: new Date(Date.now() - 1000),
          expiresAt: new Date(Date.now() + 60_000),
        }),
        ip: null,
      },
    )
    const notice = queued.find((q) => q.name === 'identity.account_locked_notice')
    await sendAccountLockedNotice(
      {
        uow,
        queue,
        mailer,
        translate: createTranslate(
          JSON.parse(
            readFileSync(new URL('../../i18n/locales/it.json', import.meta.url), 'utf8'),
          ) as unknown,
        ),
        logger: createLogger({ service: 'web', level: 'error' }),
        panelUrl: new URL('https://pannello.example.ts.net'),
        productName: 'Feedway',
        defaultTimezone: 'Europe/Rome',
      },
      notice?.data as JobPayloads['identity.account_locked_notice'],
    )
    const enabled = await enableUserEverywhere(platform, actor, locked.userId, {
      identityVerification: { method: 'in_person' },
    })
    expect(enabled.recovery?.channel).toBe('email')

    // the system email: a change and a test (their routes: platform-routes.int.test.ts)
    const mailDeps = {
      uow,
      integrations: createIntegrationStore({ keyRing: platform.keyRing }),
      clock: systemClock,
      // the system is not limited
      rateLimiter: { hit: () => Promise.reject(new Error('not used')) },
      mailer,
      translate: createTranslate(
        JSON.parse(
          readFileSync(new URL('../../i18n/locales/it.json', import.meta.url), 'utf8'),
        ) as unknown,
      ),
      logger: createLogger({ service: 'web', level: 'error' }),
      panelUrl: new URL('https://pannello.example.ts.net'),
      productName: 'Feedway',
    }
    await replacePlatformMailSettings(mailDeps, actor, {
      host: 'smtp.feedway.test',
      port: 587,
      username: 'invii@feedway.test',
      from: 'avvisi@feedway.test',
      secret: 'parola-del-registro',
    })
    expect(await sendPlatformTestEmail(mailDeps, actor, 'prova@feedway.test')).toMatchObject({
      ok: true,
    })
    // the platform's Telegram bot (its routes: platform-routes.int.test.ts)
    const botDeps = {
      uow,
      clock: systemClock,
      integrations: mailDeps.integrations,
      telegram: createTelegramBotApi({ baseUrl: new URL(env.telegram.url) }),
    }
    await replacePlatformTelegramBot(botDeps, actor, { token: TELEGRAM_MOCK.bots.platform.token })
    await removePlatformTelegramBot(botDeps, actor)
    // the external watch (its routes: platform-routes.int.test.ts)
    const watchDeps = { uow, clock: systemClock, integrations: mailDeps.integrations }
    await replaceExternalWatch(watchDeps, actor, { url: 'https://hc-ping.com/registro-segreto' })
    await removeExternalWatch(watchDeps, actor)
    // «Fai un backup adesso» (its routes: platform-routes.int.test.ts)
    await requestBackup({ uow, clock: systemClock }, actor)
  } finally {
    await handle.close()
  }
}

test('every audit action has the list of keys its data may hold', () => {
  expect(Object.keys(AUDIT_DATA_KEYS).sort()).toEqual([...AUDIT_ACTIONS].sort())
})

test('audit data holds only the listed keys and nothing personal', async () => {
  await produceEveryAction()
  const { rows } = await fx.env.admin.pool.query<{ action: string; data: Record<string, unknown> }>(
    'select action, data from audit_log',
  )
  const recorded = new Set(rows.map((r) => r.action))
  expect(AUDIT_ACTIONS.filter((a) => !NOT_EXERCISED.includes(a) && !recorded.has(a))).toEqual([])
  // with their richest data too
  const enabledKeys = rows
    .filter((r) => r.action === 'user.enabled')
    .flatMap((r) => Object.keys(r.data))
  expect(enabledKeys).toEqual(expect.arrayContaining(['passwordCleared', 'resetLinkIssued']))

  const problems: string[] = []
  for (const { action, data } of rows) {
    const allowed: readonly string[] | undefined = (
      AUDIT_DATA_KEYS as Record<string, readonly string[]>
    )[action]
    if (allowed === undefined) {
      problems.push(`${action}: no list of keys`)
      continue
    }
    for (const path of dataPaths(data))
      if (!pathAllowed(path, allowed)) problems.push(`${action}: key ${path} not listed`)
    for (const text of stringsIn(data))
      if (
        !(FIELD_NAMES[action]?.includes(text) ?? false) &&
        (LOOKS_SECRET.some((re) => re.test(text)) || looksLikeToken(text))
      )
        problems.push(`${action}: value ${JSON.stringify(text)} looks personal or secret`)
  }
  expect(problems).toEqual([])

  // and the panel's log answers the same data, nothing more
  const r = await fx.env.call('GET', `/api/v1/orgs/${fx.a.slug}/audit-log?limit=100`, undefined, {
    cookie: fx.cookies.owner,
  })
  expect(r.status).toBe(200)
  const { items } = (await r.json()) as {
    items: { action: string; data: Record<string, unknown> }[]
  }
  expect(items.length).toBeGreaterThan(0)
  for (const item of items)
    for (const path of dataPaths(item.data))
      expect(
        pathAllowed(path, AUDIT_DATA_KEYS[item.action as AuditAction]),
        `${item.action}: ${path}`,
      ).toBe(true)
})

// ---------------------------------------------------------------------------------------------

/**
 * Keys known not to hold a secret: the OpenAPI document names the `password`, `token` and
 * `appSecret` request fields and the `passwordSet` and `hasPassword` flags; the profile has `hasPassword`.
 */
const KNOWN_KEYS: Record<string, readonly string[]> = {
  'GET /api/v1/openapi.json': [
    'password',
    'token',
    'passwordSet',
    'hasPassword',
    'appSecret',
    'personalToken',
    'x-feedway-token-scope',
  ],
  'GET /api/v1/me': ['hasPassword'],
}

test.each(['owner', 'viewer'] as const)('responses never contain secrets, as %s', async (role) => {
  const ids = await fx.caseIds({ agency: 'a', actorsInWorkspace: true })
  const token = await fx.openLink()
  // the grid reads only an Instagram account of the client (plan 09 Task 12)
  await gridAccount(ids)
  // the platform's routes do not exist for an agency's people: platform-routes.int.test.ts;
  // files (photos) are no JSON to scan, and avatar.int.test.ts checks who reads them
  const gets = apiRoutes.filter(
    (r) => r.method === 'GET' && r.scope !== 'platform' && r.download === undefined,
  )
  expect(gets.length).toBeGreaterThan(0)
  for (const route of gets) {
    // a read that cannot go without its query (the plan's client and period) takes the sample
    const bare = route.request.query?.safeParse({}).success ?? true
    const query = bare ? undefined : sampleQuery(route, ids)
    const path = fill(route.path, { ...pathValues(ids), token }) + (query ? `?${query}` : '')
    const r = await fx.env.call('GET', path, undefined, { cookie: fx.cookies[role] })
    const body = await r.text()
    if (role === 'owner') expect(r.status, `${path}: ${body}`).toBe(200)
    const allowed = KNOWN_KEYS[routeKey(route)] ?? []
    expect(secretsIn(body, allowed), path).toEqual([])
  }
})
