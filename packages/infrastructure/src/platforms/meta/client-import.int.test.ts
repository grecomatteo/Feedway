import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import {
  assignAccount,
  connectWithToken,
  createWorkspace,
  importAccounts,
  listImportable,
  listProfiles,
  listProfilesWithoutClient,
  replaceClientAccounts,
  syncConnection,
  unassignAccount,
  undoClientImport,
  UNDO_WINDOW_MS,
  type AuthSessionInfo,
  type ConnectionsDeps,
} from '@app/application'
import type { OrgActor } from '@app/domain'
import { META_MOCK, startMetaMock, type MetaMock } from '@app/meta-mock'
import { createKeyRing } from '../../crypto/key-ring.js'
import { createConnectionTokens } from '../../db/accounts/connection-tokens.js'
import { createDb } from '../../db/client.js'
import type { DbHandle } from '../../db/client.js'
import { createIntegrationStore } from '../../db/integrations/integration-store.js'
import { createUnitOfWork } from '../../db/unit-of-work.js'
import { createLogger } from '../../logging/logger.js'
import { systemClock } from '../../system/clock.js'
import { uuidV7Generator } from '../../system/id-generator.js'
import { seed, startTestDatabase, withScope } from '../../testing/index.js'
import type { TestDatabase } from '../../testing/index.js'
import { createMetaGraphClient } from './graph-client.js'
import { createMetaPictureDownloader } from './picture-download.js'
import { createMetaSystemUserConnector } from './system-user-connector.js'

// The pasted token and the import (plan 03 Task 6), against the fake Graph API only. Roles and

let tdb: TestDatabase
let handle: DbHandle
let admin: pg.Client
let mock: MetaMock
let deps: ConnectionsDeps
let owner: OrgActor

const IP = '203.0.113.7'
const REQ = { ip: IP }
const { pages, instagram } = META_MOCK
const platformKey = randomBytes(32)
const keyRing = createKeyRing({ platformKey, clock: systemClock })
const integrations = createIntegrationStore({ keyRing })
const logger = createLogger({ service: 'web', level: 'error' })

function session(actor: OrgActor): AuthSessionInfo {
  const now = new Date()
  return {
    id: 'sessione',
    userId: actor.userId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 3_600_000),
    updatedAt: now,
    ipAddress: null,
    userAgent: null,
    authMethod: 'passkey',
    reauthenticatedAt: now,
  }
}

async function connect(): Promise<string> {
  const result = await connectWithToken(
    deps,
    owner,
    session(owner),
    { kind: 'meta_system_user', token: META_MOCK.tokens.systemUser },
    REQ,
  )
  return result.connection?.id ?? ''
}

const ALL = [pages.withInstagram, instagram.ofPage, pages.withoutInstagram, instagram.agencyOnly]

const rows = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  (await admin.query<T>(sql, params)).rows

const workspacesOf = (organizationId: string) =>
  rows<{ id: string; name: string; slug: string; archived: boolean }>(
    'select id, name, slug, archived_at is not null as archived from workspaces where organization_id = $1 order by slug',
    [organizationId],
  )

const assignmentsOf = (organizationId: string) =>
  rows<{ workspace_id: string; external_id: string }>(
    `select wa.workspace_id, a.external_id from workspace_accounts wa
       join social_accounts a on a.id = wa.account_id
      where wa.organization_id = $1 order by a.external_id`,
    [organizationId],
  )

const actions = async (organizationId: string) =>
  (
    await rows<{ action: string }>(
      'select action from audit_log where organization_id = $1 order by created_at, action',
      [organizationId],
    )
  ).map((r) => r.action)

async function agencyWithOwner(): Promise<OrgActor> {
  const { organizationId, userId } = await seed(tdb.runtimeUrl, async (s) => {
    const org = await s.organization()
    const user = await s.user()
    await s.member(org, user, 'owner')
    return { organizationId: org, userId: user }
  })
  await deps.uow.run({ organizationId, userId }, async (tx) => {
    await keyRing.createOrganizationKey(tx, organizationId)
    await integrations.replace(tx, organizationId, 'meta', {
      config: {
        appId: META_MOCK.app.id,
        configId: null,
        businessId: null,
        dataUseCheckupDueOn: null,
        appLive: false,
      },
      secret: META_MOCK.app.secret,
      updatedBy: userId,
      expectedVersion: null,
      verifiedAt: new Date(),
    })
  })
  return { userId, platformRole: null, organizationId, orgRole: 'owner', memberships: new Map() }
}

async function memberOf(organizationId: string, workspaceId?: string): Promise<OrgActor> {
  const userId = await seed(tdb.runtimeUrl, async (s) => {
    const user = await s.user()
    await s.member(organizationId, user, 'member')
    if (workspaceId) await s.workspaceMember(organizationId, workspaceId, user, 'manager')
    return user
  })
  return {
    userId,
    platformRole: null,
    organizationId,
    orgRole: 'member',
    memberships: new Map(workspaceId ? [[workspaceId, 'manager' as const]] : []),
  }
}

const setLimits = (organizationId: string, limits: Record<string, number>) =>
  withScope(tdb.runtimeUrl, { kind: 'system' }, (c) =>
    c.query('update organizations set limits = $2 where id = $1', [
      organizationId,
      JSON.stringify(limits),
    ]),
  )

beforeAll(async () => {
  tdb = await startTestDatabase()
  handle = createDb(tdb.runtimeUrl, { max: 4, applicationName: 'test' })
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  mock = await startMetaMock()
  const client = createMetaGraphClient({
    mode: 'mock',
    version: 'v25.0',
    baseUrl: mock.url,
    clock: systemClock,
    logger,
    timeoutMs: 500,
    retryBaseDelayMs: 1,
  })
  const connector = createMetaSystemUserConnector({
    client,
    integrations,
    pictures: createMetaPictureDownloader({ mode: 'mock', mockUrl: mock.url }),
  })
  deps = {
    uow: createUnitOfWork({ db: handle.db, ids: uuidV7Generator, logger }),
    clock: systemClock,
    ids: uuidV7Generator,
    tokens: createConnectionTokens({ keyRing }),
    connectors: { meta_system_user: connector, meta_business_login: connector },
    queue: { send: () => Promise.resolve('job') },
    logger,
  }
}, 120_000)

beforeEach(async () => {
  owner = await agencyWithOwner()
})

afterAll(async () => {
  await mock.stop()
  await admin.end()
  await handle.close()
  await tdb.stop()
})

test('«Crea N clienti»: the import creates each client with its profile, and records it', async () => {
  const connectionId = await connect()
  const result = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: ALL,
      newWorkspaces: [
        { name: 'Forno Luce', externalIds: [instagram.ofPage, pages.withInstagram] },
        { name: 'Studio Bianchi', externalIds: [pages.withoutInstagram] },
      ],
    },
    REQ,
  )
  const { organizationId } = owner
  const spaces = await workspacesOf(organizationId)
  expect(spaces.map((w) => [w.name, w.slug, w.archived])).toEqual([
    ['Forno Luce', 'forno-luce', false],
    ['Studio Bianchi', 'studio-bianchi', false],
  ])
  const forno = spaces[0]?.id
  const studio = spaces[1]?.id
  expect(await assignmentsOf(organizationId)).toEqual(
    [
      { workspace_id: forno, external_id: instagram.ofPage },
      { workspace_id: forno, external_id: pages.withInstagram },
      { workspace_id: studio, external_id: pages.withoutInstagram },
    ].sort((a, b) => a.external_id.localeCompare(b.external_id)),
  )
  expect(result.created.map((w) => w.name)).toEqual(['Forno Luce', 'Studio Bianchi'])
  expect(result.undo.workspaceIds.sort()).toEqual([forno, studio].sort())
  const log = await actions(organizationId)
  expect(log.filter((a) => a === 'workspace.created')).toHaveLength(2)
  expect(log.filter((a) => a === 'account.assigned')).toHaveLength(3)
  expect(log).toContain('accounts.imported')
  // the agency's own Instagram, imported without a client, waits in «Sistemali»
  const left = await listProfilesWithoutClient(deps, owner)
  expect(left.map((p) => p.accounts.map((a) => a.externalId))).toEqual([[instagram.agencyOnly]])
})

test('«Aggiungi a un cliente esistente»; a client of another agency is not found', async () => {
  const connectionId = await connect()
  const { organizationId } = owner
  const existing = await seed(tdb.runtimeUrl, (s) => s.workspace(organizationId, { name: 'Bar' }))
  const result = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [instagram.agencyOnly],
      assignTo: [{ workspaceId: existing, externalIds: [instagram.agencyOnly] }],
    },
    REQ,
  )
  expect(await assignmentsOf(organizationId)).toEqual([
    { workspace_id: existing, external_id: instagram.agencyOnly },
  ])
  expect(result.undo.assignments).toEqual([
    { workspaceId: existing, accountId: result.accounts[0]?.id },
  ])

  const other = await agencyWithOwner()
  const foreign = await seed(tdb.runtimeUrl, (s) => s.workspace(other.organizationId))
  await expect(
    importAccounts(
      deps,
      owner,
      {
        connectionId,
        externalIds: [pages.withoutInstagram],
        assignTo: [{ workspaceId: foreign, externalIds: [pages.withoutInstagram] }],
      },
      REQ,
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  // nothing of the refused import stays
  const imported = await rows(
    'select 1 from social_accounts where organization_id = $1 and external_id = $2',
    [organizationId, pages.withoutInstagram],
  )
  expect(imported).toEqual([])
})

test('a client may only take accounts of the same import, each once', async () => {
  const connectionId = await connect()
  const bad = [
    {
      externalIds: [pages.withoutInstagram],
      newWorkspaces: [{ name: 'Altro', externalIds: [instagram.agencyOnly] }],
    },
    {
      externalIds: [pages.withoutInstagram],
      newWorkspaces: [
        { name: 'Uno', externalIds: [pages.withoutInstagram] },
        { name: 'Due', externalIds: [pages.withoutInstagram] },
      ],
    },
    { externalIds: [pages.withoutInstagram], newWorkspaces: [{ name: 'Tre', externalIds: [] }] },
    {
      externalIds: [pages.withoutInstagram],
      newWorkspaces: [{ name: 'x', externalIds: [pages.withoutInstagram] }],
    },
  ]
  for (const input of bad)
    await expect(
      importAccounts(deps, owner, { connectionId, ...input }, REQ),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
    })
  expect(await workspacesOf(owner.organizationId)).toEqual([])
})

test('«Annulla» takes away the clients and assignments of that import, and only those', async () => {
  const connectionId = await connect()
  const { organizationId } = owner
  const before = await seed(tdb.runtimeUrl, (s) => s.workspace(organizationId, { name: 'Prima' }))
  await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withoutInstagram],
      assignTo: [{ workspaceId: before, externalIds: [pages.withoutInstagram] }],
    },
    REQ,
  )
  const result = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withInstagram, instagram.ofPage, instagram.agencyOnly],
      newWorkspaces: [{ name: 'Forno Luce', externalIds: [pages.withInstagram, instagram.ofPage] }],
      assignTo: [{ workspaceId: before, externalIds: [instagram.agencyOnly] }],
    },
    REQ,
  )
  await undoClientImport(deps, owner, result.undo, REQ)

  const spaces = await workspacesOf(organizationId)
  expect(spaces.map((w) => [w.name, w.archived]).sort()).toEqual([
    ['Forno Luce', true],
    ['Prima', false],
  ])
  // the assignment of the first import stays; the accounts stay imported
  expect(await assignmentsOf(organizationId)).toEqual([
    { workspace_id: before, external_id: pages.withoutInstagram },
  ])
  const left = await listProfilesWithoutClient(deps, owner)
  expect(left.map((p) => p.accounts.map((a) => a.externalId))).toEqual([
    [instagram.ofPage, pages.withInstagram],
    [instagram.agencyOnly],
  ])
  const log = await actions(organizationId)
  expect(log).toContain('workspace.archived')
  expect(log.filter((a) => a === 'account.unassigned')).toHaveLength(3)
  // a second «Annulla» changes nothing
  await undoClientImport(deps, owner, result.undo, REQ)
  expect((await actions(organizationId)).length).toBe(log.length)
})

test('«Annulla» leaves a client that has people working in it', async () => {
  const connectionId = await connect()
  const result = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withoutInstagram],
      newWorkspaces: [{ name: 'Studio', externalIds: [pages.withoutInstagram] }],
    },
    REQ,
  )
  const id = result.undo.workspaceIds[0] ?? ''
  await memberOf(owner.organizationId, id)
  await expect(undoClientImport(deps, owner, result.undo, REQ)).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  expect((await workspacesOf(owner.organizationId)).map((w) => w.archived)).toEqual([false])
})

test('«Annulla» leaves a client that already has files in its library', async () => {
  const connectionId = await connect()
  const result = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withoutInstagram],
      newWorkspaces: [{ name: 'Studio', externalIds: [pages.withoutInstagram] }],
    },
    REQ,
  )
  const id = result.undo.workspaceIds[0] ?? ''
  await seed(tdb.runtimeUrl, (s) =>
    s.media(owner.organizationId, id, { uploadedBy: owner.userId, kind: 'image', status: 'ready' }),
  )
  await expect(undoClientImport(deps, owner, result.undo, REQ)).rejects.toMatchObject({
    code: 'CONFLICT',
    message: expect.stringContaining('file') as unknown,
  })
  expect((await workspacesOf(owner.organizationId)).map((w) => w.archived)).toEqual([false])
})

test('a client from a profile already imported', async () => {
  const connectionId = await connect()
  const { accounts } = await importAccounts(
    deps,
    owner,
    { connectionId, externalIds: [pages.withInstagram, instagram.ofPage] },
    REQ,
  )
  const created = await createWorkspace(
    deps,
    owner,
    { name: 'Forno Luce', accountIds: accounts.map((a) => a.id) },
    REQ,
  )
  expect(created).toMatchObject({ name: 'Forno Luce', slug: 'forno-luce' })
  expect((await assignmentsOf(owner.organizationId)).map((a) => a.workspace_id)).toEqual([
    created.id,
    created.id,
  ])
  expect(await listProfilesWithoutClient(deps, owner)).toEqual([])
  // an account that does not exist, or of another agency, creates nothing
  const other = await agencyWithOwner()
  await expect(
    createWorkspace(deps, other, { name: 'Furbo', accountIds: [accounts[0]?.id ?? ''] }, REQ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await workspacesOf(other.organizationId)).toEqual([])
})

test('the workspaces limit reached imports and creates nothing', async () => {
  const connectionId = await connect()
  const { organizationId } = owner
  await setLimits(organizationId, { workspaces: 1 })
  await expect(
    importAccounts(
      deps,
      owner,
      {
        connectionId,
        externalIds: [pages.withoutInstagram, instagram.agencyOnly],
        newWorkspaces: [
          { name: 'Uno', externalIds: [pages.withoutInstagram] },
          { name: 'Due', externalIds: [instagram.agencyOnly] },
        ],
      },
      REQ,
    ),
  ).rejects.toMatchObject({ code: 'LIMIT_REACHED', details: { limit: 1 } })
  expect(await workspacesOf(organizationId)).toEqual([])
  expect(
    await rows('select 1 from social_accounts where organization_id = $1', [organizationId]),
  ).toEqual([])
})

test('two profiles with the same name get two slugs', async () => {
  const connectionId = await connect()
  await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withoutInstagram, instagram.agencyOnly],
      newWorkspaces: [
        { name: 'Gelateria', externalIds: [pages.withoutInstagram] },
        { name: 'Gelateria', externalIds: [instagram.agencyOnly] },
      ],
    },
    REQ,
  )
  const slugs = (await workspacesOf(owner.organizationId)).map((w) => w.slug)
  expect(new Set(slugs).size).toBe(2)
  expect(slugs).toContain('gelateria')
})

test('an account already in a client is marked, so it is not proposed', async () => {
  const connectionId = await connect()
  await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withoutInstagram, instagram.agencyOnly],
      newWorkspaces: [{ name: 'Studio', externalIds: [pages.withoutInstagram] }],
    },
    REQ,
  )
  const { accounts } = await listImportable(deps, owner, { connectionId })
  const inClient = Object.fromEntries(accounts.map((a) => [a.externalId, a.inClient]))
  expect(inClient[pages.withoutInstagram]).toBe(true)
  expect(inClient[instagram.agencyOnly]).toBe(false)
  expect(inClient[instagram.ofPage]).toBe(false)
})

test('a profile taken off Meta and given back: inactive, then active again in its client (E.2.4)', async () => {
  const connectionId = await connect()
  const { created } = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withInstagram, instagram.ofPage],
      newWorkspaces: [{ name: 'Forno Luce', externalIds: [pages.withInstagram, instagram.ofPage] }],
    },
    REQ,
  )
  const client = created[0]?.id
  const active = async () =>
    Object.fromEntries(
      (
        await rows<{ external_id: string; active: boolean }>(
          'select external_id, active from social_accounts where organization_id = $1',
          [owner.organizationId],
        )
      ).map((r) => [r.external_id, r.active]),
    )
  // taken from the system user on Meta: the sync closes it, and it stays in its client
  mock.scenario('asset_removed', { id: instagram.ofPage })
  try {
    await syncConnection(deps, { organizationId: owner.organizationId, connectionId })
  } finally {
    mock.scenario('default')
  }
  expect(await active()).toEqual({ [pages.withInstagram]: true, [instagram.ofPage]: false })
  // given back on Meta: found again, in a client, and to import (the panel's «Riattiva»)
  const { accounts } = await listImportable(deps, owner, { connectionId })
  const found = Object.fromEntries(accounts.map((a) => [a.externalId, [a.state, a.inClient]]))
  expect(found[instagram.ofPage]).toEqual(['to_import', true])
  expect(found[pages.withInstagram]).toEqual(['imported', true])
  // «Riattiva» imports it alone, with no client: active, in the same client, nothing created
  const again = await importAccounts(
    deps,
    owner,
    { connectionId, externalIds: [instagram.ofPage] },
    REQ,
  )
  expect(again.created).toEqual([])
  expect(await active()).toEqual({ [pages.withInstagram]: true, [instagram.ofPage]: true })
  expect((await assignmentsOf(owner.organizationId)).map((a) => a.workspace_id)).toEqual([
    client,
    client,
  ])
  expect((await workspacesOf(owner.organizationId)).map((w) => w.name)).toEqual(['Forno Luce'])
})

test('a Member neither sees «Sistemali» nor creates a client from a profile', async () => {
  const connectionId = await connect()
  const { accounts } = await importAccounts(
    deps,
    owner,
    { connectionId, externalIds: [instagram.agencyOnly] },
    REQ,
  )
  const member = await memberOf(owner.organizationId)
  await expect(listProfilesWithoutClient(deps, member)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    createWorkspace(deps, member, { name: 'Nuovo', accountIds: [accounts[0]?.id ?? ''] }, REQ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    undoClientImport(deps, member, { workspaceIds: [], assignments: [] }, REQ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

test('«Annulla» leaves what someone else did meanwhile, and only its author may use it', async () => {
  const connectionId = await connect()
  const { organizationId } = owner
  const result = await importAccounts(
    deps,
    owner,
    {
      connectionId,
      externalIds: [pages.withoutInstagram, instagram.agencyOnly],
      newWorkspaces: [{ name: 'Studio', externalIds: [pages.withoutInstagram] }],
    },
    REQ,
  )
  const studio = result.undo.workspaceIds[0] ?? ''
  // an Admin puts the agency's Instagram into the new client meanwhile
  const adminId = await seed(tdb.runtimeUrl, async (s) => {
    const user = await s.user()
    await s.member(organizationId, user, 'admin')
    return user
  })
  const admin2: OrgActor = { ...owner, userId: adminId, orgRole: 'admin' }
  const agencyIg = result.accounts.find((a) => a.externalId === instagram.agencyOnly)?.id ?? ''
  await createWorkspace(deps, admin2, { name: 'Altro' }, REQ)
  await assignAccount(deps, admin2, { workspaceId: studio, accountId: agencyIg }, REQ)

  // the Admin cannot undo the Owner's import, nor pass the Admin's own assignment as the import's
  await expect(undoClientImport(deps, admin2, result.undo, REQ)).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  await expect(
    undoClientImport(
      deps,
      owner,
      { workspaceIds: [], assignments: [{ workspaceId: studio, accountId: agencyIg }] },
      REQ,
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })

  await undoClientImport(deps, owner, result.undo, REQ)
  expect(await assignmentsOf(organizationId)).toEqual([
    { workspace_id: studio, external_id: instagram.agencyOnly },
  ])
  expect((await workspacesOf(organizationId)).find((w) => w.id === studio)?.archived).toBe(true)
})

test('«Annulla» refuses a client the import did not create, or created long ago', async () => {
  const { organizationId } = owner
  const old = await seed(tdb.runtimeUrl, (s) => s.workspace(organizationId, { name: 'Vecchio' }))
  await expect(
    undoClientImport(deps, owner, { workspaceIds: [old], assignments: [] }, REQ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  const created = await createWorkspace(deps, owner, { name: 'Appena creato' }, REQ)
  const later = { ...deps, clock: { now: () => new Date(Date.now() + UNDO_WINDOW_MS + 60_000) } }
  await expect(
    undoClientImport(later, owner, { workspaceIds: [created.id], assignments: [] }, REQ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect((await workspacesOf(organizationId)).every((w) => !w.archived)).toBe(true)
})

/** A client with Forno Luce's profile (its Page and Instagram), and its account ids. */
async function clientWithProfile() {
  const connectionId = await connect()
  const { accounts } = await importAccounts(deps, owner, { connectionId, externalIds: ALL }, REQ)
  const id = (externalId: string) => accounts.find((a) => a.externalId === externalId)?.id ?? ''
  const forno = [id(pages.withInstagram), id(instagram.ofPage)]
  const client = await createWorkspace(deps, owner, { name: 'Forno Luce', accountIds: forno }, REQ)
  return { client, forno, id }
}

test('«Togli dal cliente»: the profile leaves the client, stays imported and goes to «Sistemali»', async () => {
  const { client, forno } = await clientWithProfile()
  const { organizationId } = owner
  const before = (await actions(organizationId)).length
  expect(
    await replaceClientAccounts(
      deps,
      owner,
      { workspaceId: client.id, remove: forno, add: [] },
      REQ,
    ),
  ).toEqual({ removed: 2, added: 0, unscheduled: 0 })
  expect(await assignmentsOf(organizationId)).toEqual([])
  const log = (await actions(organizationId)).slice(before)
  expect(log).toEqual(['account.unassigned', 'account.unassigned'])
  const left = await listProfilesWithoutClient(deps, owner)
  expect(left.map((p) => p.accounts.map((a) => a.externalId).sort())).toContainEqual(
    [instagram.ofPage, pages.withInstagram].sort(),
  )
  const [count] = await rows<{ n: string }>(
    'select count(*) as n from social_accounts where organization_id = $1',
    [organizationId],
  )
  expect(Number(count?.n)).toBe(ALL.length)
})

/** A post of the client to go out on these accounts, in an hour. */
async function scheduledPost(workspaceId: string, accountIds: string[]) {
  const postId = crypto.randomUUID()
  await admin.query(
    `insert into posts (id, organization_id, workspace_id, type, status, scheduled_at, options,
                        created_by, updated_by)
     values ($1, $2, $3, 'photo', 'scheduled', now() + interval '1 hour',
             '{"shareToFeed":true,"choices":[]}', $4, $4)`,
    [postId, owner.organizationId, workspaceId, owner.userId],
  )
  for (const accountId of accountIds)
    await admin.query(
      `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status)
       values ($1, $2, $3, $4, $5, 'scheduled')`,
      [crypto.randomUUID(), owner.organizationId, workspaceId, postId, accountId],
    )
  return postId
}

const postStatus = async (postId: string) =>
  (await rows<{ status: string }>('select status from posts where id = $1', [postId]))[0]?.status

test('«Togli dal cliente» with posts to go out: the client says how many, they go back to draft', async () => {
  const { client, forno, id } = await clientWithProfile()
  const { organizationId } = owner
  const studio = id(pages.withoutInstagram)
  await assignAccount(deps, owner, { workspaceId: client.id, accountId: studio }, REQ)
  const only = await scheduledPost(client.id, forno)
  const both = await scheduledPost(client.id, [forno[1] ?? '', studio])
  const counts = (await listProfiles(deps, owner, { workspaceId: client.id })).map((p) => [
    p.accounts.length,
    p.scheduledPosts,
  ])
  expect(counts.sort()).toEqual([
    [1, 1],
    [2, 2],
  ])
  const before = (await actions(organizationId)).length
  expect(
    await replaceClientAccounts(
      deps,
      owner,
      { workspaceId: client.id, remove: forno, add: [] },
      REQ,
    ),
  ).toEqual({ removed: 2, added: 0, unscheduled: 2 })
  expect(await postStatus(only)).toBe('draft')
  // the other profile of the client still publishes it
  expect(await postStatus(both)).toBe('scheduled')
  expect((await actions(organizationId)).slice(before).sort()).toEqual(
    [
      'account.unassigned',
      'account.unassigned',
      'post.target_cancelled',
      'post.unscheduled',
    ].sort(),
  )
  const [cancel] = await rows<{ data: unknown }>(
    `select data from audit_log where organization_id = $1 and action = 'post.target_cancelled'
       and entity_id = $2`,
    [organizationId, both],
  )
  expect(cancel?.data).toEqual({ accountId: forno[1], reason: 'account_unassigned' })
  // one account out alone, as the API's DELETE does
  expect((await listProfiles(deps, owner, { workspaceId: client.id }))[0]?.scheduledPosts).toBe(1)
  await unassignAccount(deps, owner, { workspaceId: client.id, accountId: studio }, REQ)
  expect(await postStatus(both)).toBe('draft')
})

test('«Sostituisci profilo» swaps the accounts in one go, or changes nothing', async () => {
  const { client, forno, id } = await clientWithProfile()
  const { organizationId } = owner
  const studio = id(pages.withoutInstagram)
  // an inactive account to add: nothing moves, the old profile stays
  await admin.query('update social_accounts set active = false where id = $1', [studio])
  // «Sistemali» and the page's picker do not offer it
  expect(
    (await listProfilesWithoutClient(deps, owner)).flatMap((p) => p.accounts.map((a) => a.id)),
  ).not.toContain(studio)
  await expect(
    replaceClientAccounts(
      deps,
      owner,
      { workspaceId: client.id, remove: forno, add: [studio] },
      REQ,
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect((await assignmentsOf(organizationId)).map((a) => a.external_id).sort()).toEqual(
    [instagram.ofPage, pages.withInstagram].sort(),
  )
  await admin.query('update social_accounts set active = true where id = $1', [studio])
  expect(
    await replaceClientAccounts(
      deps,
      owner,
      { workspaceId: client.id, remove: forno, add: [studio] },
      REQ,
    ),
  ).toEqual({ removed: 2, added: 1, unscheduled: 0 })
  expect(await assignmentsOf(organizationId)).toEqual([
    { workspace_id: client.id, external_id: pages.withoutInstagram },
  ])
  // the same change again changes and records nothing
  const before = (await actions(organizationId)).length
  expect(
    await replaceClientAccounts(
      deps,
      owner,
      { workspaceId: client.id, remove: forno, add: [studio] },
      REQ,
    ),
  ).toEqual({ removed: 0, added: 0, unscheduled: 0 })
  expect(await actions(organizationId)).toHaveLength(before)
})

test('profiles of a client: only Owner and Admin, never an archived client, nothing of another agency', async () => {
  const { client, forno } = await clientWithProfile()
  const input = { workspaceId: client.id, remove: forno, add: [] }
  // a Manager of the client sees it, but does not change its profiles
  const manager = await memberOf(owner.organizationId, client.id)
  await expect(replaceClientAccounts(deps, manager, input, REQ)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  })
  // an account or a client of another agency is not found
  const other = await agencyWithOwner()
  await expect(replaceClientAccounts(deps, other, input, REQ)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
  const elsewhere = await seed(tdb.runtimeUrl, (s) =>
    s.workspace(other.organizationId, { name: 'Altro' }),
  )
  await expect(
    replaceClientAccounts(deps, other, { workspaceId: elsewhere, remove: [], add: forno }, REQ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  // an empty change, the same account on both sides, too many accounts: not valid
  for (const bad of [
    { remove: [], add: [] },
    { remove: forno, add: forno.slice(0, 1) },
    { remove: Array.from({ length: 21 }, () => crypto.randomUUID()), add: [] },
  ])
    await expect(
      replaceClientAccounts(deps, owner, { workspaceId: client.id, ...bad }, REQ),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
  await admin.query('update workspaces set archived_at = now() where id = $1', [client.id])
  await expect(replaceClientAccounts(deps, owner, input, REQ)).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  expect(await assignmentsOf(owner.organizationId)).toHaveLength(2)
})
