import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Tx, UnitOfWork } from '@app/application'
import type { TargetStatus } from '@app/domain'
import { createDb, type DbHandle } from '../client.js'
import { createUnitOfWork } from '../unit-of-work.js'
import { createLogger } from '../../logging/logger.js'
import { uuidV7Generator } from '../../system/id-generator.js'
import { seed, startTestDatabase, withScope, type TestDatabase } from '../../testing/index.js'

// Accounts taken out of a client with posts still to go out (review of 0.20.0, Matteo 11/12):
// a post going out only on them goes back to draft, any other loses just those destinations.

let tdb: TestDatabase
let handle: DbHandle
let uow: UnitOfWork
let orgA: string, orgB: string, userA: string, wsA: string, wsA2: string, wsB: string
let igA: string, fbA: string, otherA: string, igB: string

const runA = <T>(fn: (tx: Tx) => Promise<T>) => uow.run({ organizationId: orgA, userId: null }, fn)
const runB = <T>(fn: (tx: Tx) => Promise<T>) => uow.run({ organizationId: orgB, userId: null }, fn)

async function newPost(
  organizationId: string,
  workspaceId: string,
  accounts: { accountId: string; status: TargetStatus; inPanel?: boolean }[],
  postStatus = 'scheduled',
) {
  const postId = randomUUID()
  await withScope(tdb.runtimeUrl, { kind: 'system' }, async (c) => {
    await c.query(
      `insert into posts (id, organization_id, workspace_id, type, status, scheduled_at, options,
                          created_by, updated_by)
       values ($1, $2, $3, 'photo', $4, now() + interval '1 hour',
               '{"shareToFeed":true,"choices":[]}', $5, $5)`,
      [postId, organizationId, workspaceId, postStatus, userA],
    )
    for (const [i, a] of accounts.entries())
      await c.query(
        `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status,
                                   verification, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))`,
        [
          randomUUID(),
          organizationId,
          workspaceId,
          postId,
          a.accountId,
          a.status,
          a.inPanel ? { cancelledInPanel: true } : null,
          i,
        ],
      )
  })
  return postId
}

const stateOf = (postId: string) =>
  withScope(tdb.runtimeUrl, { kind: 'system' }, async (c) => {
    const post = await c.query<{ status: string; version: number; updated_by: string }>(
      'select status, version, updated_by from posts where id = $1',
      [postId],
    )
    const targets = await c.query<{
      account_id: string
      status: string
      in_panel: boolean
      generation: number
    }>(
      `select account_id, status, generation,
              coalesce((verification -> 'cancelledInPanel') = 'true'::jsonb, false) as in_panel
       from post_targets where post_id = $1 order by created_at`,
      [postId],
    )
    return {
      status: post.rows[0]?.status,
      version: post.rows[0]?.version,
      targets: targets.rows.map((t) => `${t.account_id}:${t.status}${t.in_panel ? ':panel' : ''}`),
      generations: targets.rows.map((t) => t.generation),
    }
  })

beforeAll(async () => {
  tdb = await startTestDatabase()
  handle = createDb(tdb.runtimeUrl, { max: 4, applicationName: 'take-off-accounts' })
  uow = createUnitOfWork({
    db: handle.db,
    ids: uuidV7Generator,
    logger: createLogger({ service: 'worker', level: 'error' }),
  })
  ;({ orgA, orgB, userA, wsA, wsA2, wsB, igA, fbA, otherA, igB } = await seed(
    tdb.runtimeUrl,
    async (s) => {
      const orgA = await s.organization()
      const orgB = await s.organization()
      const userA = await s.user()
      await s.member(orgA, userA, 'owner')
      const wsA = await s.workspace(orgA)
      const wsA2 = await s.workspace(orgA)
      const wsB = await s.workspace(orgB)
      return {
        orgA,
        orgB,
        userA,
        wsA,
        wsA2,
        wsB,
        // in two clients: taken out of one, it still publishes for the other
        igA: await s.account(orgA, { workspaceIds: [wsA, wsA2] }),
        fbA: await s.account(orgA, { platform: 'facebook', workspaceIds: [wsA] }),
        otherA: await s.account(orgA, { workspaceIds: [wsA] }),
        igB: await s.account(orgB, { workspaceIds: [wsB] }),
      }
    },
  ))
}, 120_000)

afterAll(async () => {
  await handle.close()
  await tdb.stop()
})

test('the posts to go out on the accounts are found, then taken off them', async () => {
  const scope = { organizationId: orgA, workspaceId: wsA }
  // going out only on the profile taken out: back to draft
  const only = await newPost(orgA, wsA, [
    { accountId: igA, status: 'scheduled' },
    { accountId: fbA, status: 'ready' },
  ])
  // also on another profile of the client: that one still goes out
  const shared = await newPost(orgA, wsA, [
    { accountId: igA, status: 'scheduled' },
    { accountId: otherA, status: 'scheduled' },
  ])
  // already out on one account, waiting on the other
  const partial = await newPost(
    orgA,
    wsA,
    [
      { accountId: fbA, status: 'published' },
      { accountId: igA, status: 'retrying' },
    ],
    'publishing',
  )
  // left alone: being published, a draft, a post of another account
  const publishing = await newPost(
    orgA,
    wsA,
    [{ accountId: igA, status: 'publishing' }],
    'publishing',
  )
  const draft = await newPost(orgA, wsA, [{ accountId: igA, status: 'draft' }], 'draft')
  const elsewhere = await newPost(orgA, wsA, [{ accountId: otherA, status: 'scheduled' }])
  const otherClient = await newPost(orgA, wsA2, [{ accountId: igA, status: 'scheduled' }])
  // paused only there: back to draft; paused next to another profile: that one goes on
  const pausedOnly = await newPost(orgA, wsA, [{ accountId: igA, status: 'paused' }], 'paused')
  const pausedShared = await newPost(
    orgA,
    wsA,
    [
      { accountId: otherA, status: 'scheduled' },
      { accountId: igA, status: 'paused' },
    ],
    'paused',
  )
  // a destination a person cancelled does not come back in the draft
  const withCancelled = await newPost(orgA, wsA, [
    { accountId: igA, status: 'scheduled' },
    { accountId: otherA, status: 'cancelled', inPanel: true },
  ])

  const found = await runA((tx) => tx.posts.scheduledOnAccounts(scope, [igA, fbA]))
  expect(new Set(found.map((f) => f.postId))).toEqual(
    new Set([only, shared, partial, pausedOnly, pausedShared, withCancelled]),
  )
  expect(found.filter((f) => f.postId === only).map((f) => f.accountId)).toHaveLength(2)

  const before = await stateOf(shared)
  const result = await runA((tx) => tx.posts.takeOffAccounts(scope, [igA, fbA], userA))
  expect(new Set(result.drafted)).toEqual(new Set([only, pausedOnly, withCancelled]))
  expect(new Set(result.cancelled)).toEqual(
    new Set([
      { postId: shared, accountId: igA },
      { postId: partial, accountId: igA },
      { postId: pausedShared, accountId: igA },
    ]),
  )

  // the draft keeps no destination the client no longer has, nor one cancelled by a person
  for (const post of [only, pausedOnly, withCancelled])
    expect(await stateOf(post)).toMatchObject({ status: 'draft', targets: [] })
  expect(await stateOf(pausedShared)).toMatchObject({
    status: 'scheduled',
    targets: [`${otherA}:scheduled`, `${igA}:cancelled:panel`],
  })
  expect((await stateOf(otherClient)).targets).toEqual([`${igA}:scheduled`])
  const after = await stateOf(shared)
  expect(after).toMatchObject({
    status: 'scheduled',
    targets: [`${igA}:cancelled:panel`, `${otherA}:scheduled`],
  })
  // an editor open on the post reads it again; a job of the old round finds nothing to do
  expect(after.version).toBe((before.version ?? 0) + 1)
  expect(after.generations[0]).toBe((before.generations[0] ?? 0) + 1)
  expect(await stateOf(partial)).toMatchObject({
    status: 'published',
    targets: [`${fbA}:published`, `${igA}:cancelled:panel`],
  })
  expect((await stateOf(publishing)).targets).toEqual([`${igA}:publishing`])
  expect((await stateOf(draft)).targets).toEqual([`${igA}:draft`])
  expect((await stateOf(elsewhere)).targets).toEqual([`${otherA}:scheduled`])

  // nothing left to take off
  expect(await runA((tx) => tx.posts.scheduledOnAccounts(scope, [igA, fbA]))).toEqual([])
  expect(await runA((tx) => tx.posts.takeOffAccounts(scope, [igA, fbA], userA))).toEqual({
    drafted: [],
    cancelled: [],
  })
})

test("another agency's posts are never found nor touched", async () => {
  const post = await newPost(orgB, wsB, [{ accountId: igB, status: 'scheduled' }])
  const scopeA = { organizationId: orgA, workspaceId: wsB }
  expect(await runA((tx) => tx.posts.scheduledOnAccounts(scopeA, [igB]))).toEqual([])
  expect(await runA((tx) => tx.posts.takeOffAccounts(scopeA, [igB], userA))).toEqual({
    drafted: [],
    cancelled: [],
  })
  expect((await stateOf(post)).status).toBe('scheduled')
  // the agency itself finds it
  const scopeB = { organizationId: orgB, workspaceId: wsB }
  expect(await runB((tx) => tx.posts.scheduledOnAccounts(scopeB, [igB]))).toEqual([
    { postId: post, accountId: igB },
  ])
})
