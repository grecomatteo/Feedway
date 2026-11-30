import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { resolveShareToken, recordShareView } from '@app/application'
import type { NewShareLink, Tx, UnitOfWork } from '@app/application'
import { DEFAULT_SHARE_LINK_OPTIONS } from '@app/domain'
import { createDb, type DbHandle } from '../client.js'
import { createUnitOfWork } from '../unit-of-work.js'
import { createTokenService } from '../../crypto/tokens.js'
import { createLogger } from '../../logging/logger.js'
import { uuidV7Generator } from '../../system/id-generator.js'
import { seed, startTestDatabase, type TestDatabase } from '../../testing/index.js'

// The client's links (plan 10 Task 4): written and read back in the client's scope, the
// password's version that goes up, the active ones counted for the limit, the token found only
// in the system scope, the state the public host gets and the openings counted once a minute.

let tdb: TestDatabase
let handle: DbHandle
let uow: UnitOfWork
let org: string, other: string, suspended: string, user: string
let ws: string, ws2: string, archived: string, wsOfSuspended: string
const tokens = createTokenService()

const run = <T>(fn: (tx: Tx) => Promise<T>, organizationId = org) =>
  uow.run({ organizationId, userId: user }, fn)
const scope = (workspaceId = ws, organizationId = org) => ({ organizationId, workspaceId })

function newLink(over: Partial<NewShareLink> & { token?: string } = {}) {
  const { token = randomBytes(24).toString('base64url'), ...rest } = over
  const link: NewShareLink = {
    id: uuidV7Generator.newId(),
    organizationId: org,
    workspaceId: ws,
    tokenHash: tokens.hash(token),
    label: 'Per Marco',
    createdBy: user,
    options: { ...DEFAULT_SHARE_LINK_OPTIONS },
    passwordHash: null,
    expiresAt: null,
    ...rest,
  }
  return { link, token }
}

const create = (over: Parameters<typeof newLink>[0] = {}) => {
  const { link, token } = newLink(over)
  return run((tx) => tx.shareLinks.create(link), link.organizationId).then((record) => ({
    record,
    token,
  }))
}

beforeAll(async () => {
  tdb = await startTestDatabase()
  handle = createDb(tdb.runtimeUrl, { max: 2, applicationName: 'share-links' })
  uow = createUnitOfWork({
    db: handle.db,
    ids: uuidV7Generator,
    logger: createLogger({ service: 'web', level: 'error' }),
  })
  ;({ org, other, suspended, user, ws, ws2, archived, wsOfSuspended } = await seed(
    tdb.runtimeUrl,
    async (s) => {
      const org = await s.organization()
      const other = await s.organization()
      const suspended = await s.organization({ status: 'suspended' })
      const user = await s.user()
      await s.member(org, user, 'owner')
      return {
        org,
        other,
        suspended,
        user,
        ws: await s.workspace(org),
        ws2: await s.workspace(org),
        archived: await s.workspace(org, { archived: true }),
        wsOfSuspended: await s.workspace(suspended),
      }
    },
  ))
}, 120_000)

afterAll(async () => {
  await handle.close()
  await tdb.stop()
})

describe('the links of a client', () => {
  test('a link is written and read back with its options, never seen from another client', async () => {
    const { record } = await create({ options: { ...DEFAULT_SHARE_LINK_OPTIONS, caption: false } })
    expect(record).toMatchObject({
      organizationId: org,
      workspaceId: ws,
      label: 'Per Marco',
      options: { ...DEFAULT_SHARE_LINK_OPTIONS, caption: false },
      passwordHash: null,
      passwordVersion: 1,
      expiresAt: null,
      revokedAt: null,
      lastViewedAt: null,
      viewCount: 0,
    })
    expect(await run((tx) => tx.shareLinks.find(scope(), record.id))).toEqual(record)
    expect(await run((tx) => tx.shareLinks.find(scope(ws2), record.id))).toBeNull()
    expect(await run((tx) => tx.shareLinks.find(scope(), 'not-an-id'))).toBeNull()
    // newest first
    const { record: newer } = await create()
    const listed = (await run((tx) => tx.shareLinks.list(scope()))).map((l) => l.id)
    expect(listed.indexOf(newer.id)).toBeLessThan(listed.indexOf(record.id))
  })

  test('a new or removed password raises its version; a new name does not', async () => {
    const { record } = await create()
    const read = () => run((tx) => tx.shareLinks.find(scope(), record.id))
    expect(await run((tx) => tx.shareLinks.update(scope(), record.id, { label: 'Per Anna' }))).toBe(
      true,
    )
    expect(await read()).toMatchObject({ label: 'Per Anna', passwordVersion: 1 })
    await run((tx) => tx.shareLinks.update(scope(), record.id, { passwordHash: '$argon2id$uno' }))
    expect(await read()).toMatchObject({ passwordHash: '$argon2id$uno', passwordVersion: 2 })
    await run((tx) => tx.shareLinks.update(scope(), record.id, { passwordHash: null }))
    expect(await read()).toMatchObject({ passwordHash: null, passwordVersion: 3 })
    expect(await run((tx) => tx.shareLinks.update(scope(ws2), record.id, { label: 'X' }))).toBe(
      false,
    )
  })

  test('the active links are those not revoked and not expired', async () => {
    const before = await run((tx) => tx.shareLinks.countActive(scope(ws2), new Date()))
    const now = new Date('2027-03-01T10:00:00Z')
    await create({ workspaceId: ws2 })
    await create({ workspaceId: ws2, expiresAt: new Date('2027-03-01T10:00:01Z') })
    await create({ workspaceId: ws2, expiresAt: new Date('2027-03-01T10:00:00Z') })
    const { record: revoked } = await create({ workspaceId: ws2 })
    expect(await run((tx) => tx.shareLinks.revoke(scope(ws2), revoked.id, now))).toBe(true)
    // revoked once: the second time changes nothing
    expect(await run((tx) => tx.shareLinks.revoke(scope(ws2), revoked.id, new Date()))).toBe(false)
    expect((await run((tx) => tx.shareLinks.find(scope(ws2), revoked.id)))?.revokedAt).toEqual(now)
    expect(await run((tx) => tx.shareLinks.countActive(scope(ws2), now))).toBe(before + 2)
  })
})

describe('the token', () => {
  test('is found in the system scope only, never from another agency', async () => {
    const { record, token } = await create()
    const hash = tokens.hash(token)
    expect(await uow.runAsSystem('test', (tx) => tx.shareLinks.findByTokenHash(hash))).toEqual({
      id: record.id,
      organizationId: org,
      workspaceId: ws,
      expiresAt: null,
      revokedAt: null,
    })
    expect(await run((tx) => tx.shareLinks.findByTokenHash(hash), other)).toBeNull()
  })

  test('two links never share a token', async () => {
    const { token } = await create()
    await expect(create({ token })).rejects.toMatchObject({
      cause: { constraint: 'share_links_token_hash_idx' },
    })
  })

  test('the public host gets where the link lives and its state, the same for what is gone', async () => {
    const now = new Date('2027-03-01T10:00:00Z')
    const deps = { uow, clock: { now: () => now }, tokens }
    const resolve = (token: string) => resolveShareToken(deps, token)
    expect(await resolve('not-a-token')).toBeNull()
    expect(await resolve('A'.repeat(32))).toBeNull()
    const active = await create()
    expect(await resolve(active.token)).toEqual({
      organizationId: org,
      workspaceId: ws,
      linkId: active.record.id,
      state: 'active',
    })
    const expired = await create({ expiresAt: now })
    expect((await resolve(expired.token))?.state).toBe('expired')
    const revoked = await create()
    await run((tx) => tx.shareLinks.revoke(scope(), revoked.record.id, now))
    expect((await resolve(revoked.token))?.state).toBe('revoked')
    const ofArchived = await create({ workspaceId: archived })
    expect((await resolve(ofArchived.token))?.state).toBe('unavailable')
    const ofSuspended = await create({ organizationId: suspended, workspaceId: wsOfSuspended })
    expect((await resolve(ofSuspended.token))?.state).toBe('unavailable')
  })
})

describe('the openings', () => {
  test('are counted at most once a minute, without moving the time of the last change', async () => {
    const { record, token } = await create()
    let now = new Date('2027-03-01T10:00:00Z')
    const deps = { uow, clock: { now: () => now }, tokens }
    const open = async () => {
      const link = await resolveShareToken(deps, token)
      if (link) await recordShareView(deps, link)
    }
    await open()
    now = new Date('2027-03-01T10:00:59Z')
    await open()
    now = new Date('2027-03-01T10:01:00Z')
    await open()
    expect(await run((tx) => tx.shareLinks.find(scope(), record.id))).toMatchObject({
      viewCount: 2,
      lastViewedAt: now,
      updatedAt: record.updatedAt,
    })
    // a revoked link counts nothing
    await run((tx) => tx.shareLinks.revoke(scope(), record.id, now))
    now = new Date('2027-03-01T11:00:00Z')
    await open()
    expect((await run((tx) => tx.shareLinks.find(scope(), record.id)))?.viewCount).toBe(2)
  })
})
