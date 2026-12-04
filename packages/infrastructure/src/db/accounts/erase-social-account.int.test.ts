import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { postStatusFromTargets, type TargetStatus } from '@app/domain'
import {
  backupCommands,
  seed,
  startTestDatabase,
  withScope,
  type TestDatabase,
} from '../../testing/index.js'

// The SQL of the request to erase an account's data (plan 12 Task 2, P3), run as the runbook runs
// it: psql as postgres, outside row level security, with -v and the file on stdin.

const sqlFile = readFileSync(
  fileURLToPath(new URL('../../../../../scripts/sql/erase-social-account.sql', import.meta.url)),
  'utf8',
)

let tdb: TestDatabase

beforeAll(async () => {
  tdb = await startTestDatabase()
}, 120_000)

afterAll(async () => {
  await tdb.stop()
})

function erase(vars: Record<string, string>) {
  const args = [tdb.adminUrl, '-X']
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`)
  args.push('-f', '-')
  const run = spawnSync(backupCommands().psql, args, { input: sqlFile, encoding: 'utf8' })
  return { status: run.status, out: `${run.stdout}\n${run.stderr}` }
}

const query = <R extends object>(sql: string, params: unknown[] = []) =>
  withScope(tdb.adminUrl, { kind: 'system' }, async (c) => (await c.query<R>(sql, params)).rows)

/** Everything the file may touch, for one agency: to compare before and after a stop. */
const snapshot = (org: string) =>
  query(
    `select
       (select json_agg(s order by s.id) from social_accounts s where s.organization_id = $1) as accounts,
       (select json_agg(c order by c.id) from account_connections c where c.organization_id = $1) as connections,
       (select json_agg(w order by w.workspace_id, w.account_id) from workspace_accounts w where w.organization_id = $1) as clients,
       (select json_agg(p order by p.id) from posts p where p.organization_id = $1) as posts,
       (select json_agg(t order by t.id) from post_targets t where t.organization_id = $1) as targets,
       (select json_agg(a order by a.id) from target_attempts a where a.organization_id = $1) as attempts,
       (select json_agg(g order by g.id) from account_groups g where g.organization_id = $1) as groups`,
    [org],
  )

/** Two agencies, each with a client, an Instagram and a Facebook Page, a group and a post. */
async function world() {
  const w = await seed(tdb.adminUrl, async (s) => {
    const user = await s.user()
    const orgA = await s.organization()
    const orgB = await s.organization()
    const wsA = await s.workspace(orgA)
    const wsB = await s.workspace(orgB)
    return {
      user,
      orgA,
      orgB,
      wsA,
      wsB,
      igA: await s.account(orgA, { workspaceIds: [wsA] }),
      fbA: await s.account(orgA, { platform: 'facebook', workspaceIds: [wsA] }),
      igB: await s.account(orgB, { workspaceIds: [wsB] }),
      fbB: await s.account(orgB, { platform: 'facebook', workspaceIds: [wsB] }),
    }
  })
  for (const [org, ws, ig, fb] of [
    [w.orgA, w.wsA, w.igA, w.fbA],
    [w.orgB, w.wsB, w.igB, w.fbB],
  ] as const) {
    await query(
      `insert into account_groups (id, organization_id, workspace_id, name, account_ids)
       values ($1, $2, $3, 'Tutti', $4)`,
      [randomUUID(), org, ws, [ig, fb]],
    )
    await post(org, ws, w.user, [
      { account: ig, status: 'confirmed' },
      { account: fb, status: 'confirmed' },
    ])
  }
  return w
}

/** A post with one destination per account, each with one attempt. */
async function post(
  org: string,
  ws: string,
  user: string,
  targets: { account: string; status: string; claimedUntil?: string }[],
  status = 'scheduled',
) {
  const id = randomUUID()
  await query(
    `insert into posts (id, organization_id, workspace_id, type, status, scheduled_at, options,
                        created_by, updated_by)
     values ($1, $2, $3, 'photo', $4, now() + interval '1 day',
             '{"shareToFeed":true,"choices":[]}', $5, $5)`,
    [id, org, ws, status, user],
  )
  for (const t of targets) {
    const targetId = randomUUID()
    await query(
      `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status,
                                 claimed_until)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [targetId, org, ws, id, t.account, t.status, t.claimedUntil ?? null],
    )
    await query(
      `insert into target_attempts (id, organization_id, workspace_id, target_id, step, outcome,
                                    duration_ms)
       values ($1, $2, $3, $4, 'publish', 'done', 10)`,
      [randomUUID(), org, ws, targetId],
    )
  }
  return id
}

const count = async (sql: string, params: unknown[]) =>
  Number((await query<{ n: string }>(sql, params))[0]?.n)

describe('erase-social-account.sql', () => {
  test('erases the account, its destinations and its connection, in its agency only', async () => {
    const w = await world()
    const onlyIg = await post(w.orgA, w.wsA, w.user, [{ account: w.igA, status: 'scheduled' }])
    const bothOut = await post(
      w.orgA,
      w.wsA,
      w.user,
      [
        { account: w.igA, status: 'failed' },
        { account: w.fbA, status: 'published' },
      ],
      'partial',
    )
    const [before] = await query<{ version: number }>('select version from posts where id = $1', [
      onlyIg,
    ])
    // the statistics of the account (plan 12b): a day, a reading of the followers and a post
    for (const [org, account] of [
      [w.orgA, w.igA],
      [w.orgB, w.igB],
    ] as const) {
      await query(
        `insert into account_stats_daily (organization_id, social_account_id, day, followers, fetched_at)
         values ($1, $2, '2026-12-01', 100, now())`,
        [org, account],
      )
      await query(
        `insert into account_followers (organization_id, social_account_id, read_at, followers)
         values ($1, $2, now(), 100)`,
        [org, account],
      )
      await query(
        `insert into post_stats (id, organization_id, social_account_id, external_media_id, media_type)
         values ($1, $2, $3, '1790000000000001', 'image')`,
        [randomUUID(), org, account],
      )
    }
    const otherAgency = await snapshot(w.orgB)

    const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain('COMMIT')
    expect(run.out).toContain(`org/${w.orgA}/accounts/${w.igA}/`)
    expect(run.out).toContain(`org/${w.orgA}/insights/${w.igA}/`)
    for (const table of ['account_stats_daily', 'account_followers', 'post_stats'])
      expect(
        await count(`select count(*) as n from ${table} where social_account_id = $1`, [w.igA]),
      ).toBe(0)
    // the other agency's statistics stay
    expect(
      await count('select count(*) as n from post_stats where social_account_id = $1', [w.igB]),
    ).toBe(1)
    expect(await count('select count(*) as n from social_accounts where id = $1', [w.igA])).toBe(0)
    expect(
      await count('select count(*) as n from workspace_accounts where account_id = $1', [w.igA]),
    ).toBe(0)
    expect(
      await count('select count(*) as n from post_targets where account_id = $1', [w.igA]),
    ).toBe(0)
    // the attempts go with their destinations: one per remaining destination of agency A
    expect(
      await count(
        `select count(*) as n from target_attempts a
         where a.organization_id = $1
           and not exists (select 1 from post_targets t where t.id = a.target_id)`,
        [w.orgA],
      ),
    ).toBe(0)
    // its own connection had no other account
    expect(
      await count(
        `select count(*) as n from account_connections c
         where c.organization_id = $1
           and not exists (select 1 from social_accounts s where s.connection_id = c.id)`,
        [w.orgA],
      ),
    ).toBe(0)
    // the post that had only that destination is a draft again, with a new version
    const [draft] = await query<{ status: string; version: number }>(
      'select status, version from posts where id = $1',
      [onlyIg],
    )
    expect(draft).toEqual({ status: 'draft', version: (before?.version ?? 0) + 1 })
    // a post with another destination already out keeps that one, with the state it now gives
    const kept = await query<{ status: string; account_id: string }>(
      `select p.status, t.account_id from posts p join post_targets t on t.post_id = p.id
       where p.id = $1`,
      [bothOut],
    )
    expect(kept).toEqual([{ status: 'published', account_id: w.fbA }])
    // the saved group keeps the Page only
    const groups = await query<{ account_ids: string[] }>(
      'select account_ids from account_groups where organization_id = $1',
      [w.orgA],
    )
    expect(groups).toEqual([{ account_ids: [w.fbA] }])
    // the other agency did not change
    expect(await snapshot(w.orgB)).toEqual(otherAgency)
  })

  test('without confirm=yes it shows the numbers and changes nothing', async () => {
    const w = await world()
    await post(w.orgA, w.wsA, w.user, [{ account: w.igA, status: 'scheduled' }])
    const before = await snapshot(w.orgA)

    const run = erase({ org: w.orgA, account: w.igA })

    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain('ROLLBACK')
    expect(run.out).toMatch(/account cancellati[\s\S]*\b1\b/)
    expect(await snapshot(w.orgA)).toEqual(before)
  })

  test('confirm with another word than yes changes nothing', async () => {
    const w = await world()
    const before = await snapshot(w.orgA)

    const run = erase({ org: w.orgA, account: w.igA, confirm: '1' })

    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain('ROLLBACK')
    expect(await snapshot(w.orgA)).toEqual(before)
  })

  test.each([
    ['scheduled', 'published', 'publishing', 'published'],
    ['paused', 'confirmed', 'paused', 'published'],
    ['failed', 'problem', 'partial', 'problem'],
    ['problem', 'failed', 'partial', 'failed'],
    ['scheduled', 'cancelled', 'scheduled', 'cancelled'],
  ])('an erased %s next to a %s: the post goes from %s to %s', async (erased, other, from, to) => {
    const w = await world()
    const id = await post(
      w.orgA,
      w.wsA,
      w.user,
      [
        { account: w.igA, status: erased },
        { account: w.fbA, status: other },
      ],
      from,
    )

    const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

    expect(run.status, run.out).toBe(0)
    const [after] = await query<{ status: string }>('select status from posts where id = $1', [id])
    expect(after?.status).toBe(to)
    // the SQL's rule and the domain's give the same state
    expect(after?.status).toBe(postStatusFromTargets([other as TargetStatus]))
  })

  test('a draft with only that destination stays a draft, with a new version, and is counted', async () => {
    const w = await world()
    const id = await post(w.orgA, w.wsA, w.user, [{ account: w.igA, status: 'draft' }], 'draft')
    const [before] = await query<{ version: number }>('select version from posts where id = $1', [
      id,
    ])

    const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

    expect(run.status, run.out).toBe(0)
    // the world's post keeps the Page; the draft has none left
    expect(run.out).toMatch(/post in bozza, senza destinazioni \| 1\b/)
    expect(run.out).toMatch(/post con altre destinazioni +\| 1\b/)
    const [after] = await query<{ status: string; version: number }>(
      'select status, version from posts where id = $1',
      [id],
    )
    expect(after).toEqual({ status: 'draft', version: (before?.version ?? 0) + 1 })
  })

  test('a connection that another account still uses stays', async () => {
    const w = await world()
    // the Page moved onto the Instagram's connection, as two accounts of one system user
    await query(
      `update social_accounts set connection_id =
         (select connection_id from social_accounts where id = $1) where id = $2`,
      [w.igA, w.fbA],
    )
    const [conn] = await query<{ connection_id: string }>(
      'select connection_id from social_accounts where id = $1',
      [w.igA],
    )

    const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

    expect(run.status, run.out).toBe(0)
    expect(
      await count('select count(*) as n from account_connections where id = $1', [
        conn?.connection_id,
      ]),
    ).toBe(1)
  })

  test.each([
    ['a destination being published', { status: 'publishing' }],
    ['a destination being prepared', { status: 'preparing' }],
    ['a prepared destination', { status: 'ready' }],
    ['an uncertain call', { status: 'unknown' }],
    ['a destination retrying', { status: 'retrying' }],
    ['a destination being checked', { status: 'verifying' }],
    [
      'a destination claimed by the worker',
      { status: 'scheduled', claimedUntil: new Date(Date.now() + 600_000).toISOString() },
    ],
  ])('stops without changing anything with %s', async (_, target) => {
    const w = await world()
    await post(w.orgA, w.wsA, w.user, [{ account: w.igA, ...target }])
    const before = await snapshot(w.orgA)

    const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

    expect(run.status).not.toBe(0)
    expect(run.out).toContain('in pubblicazione')
    expect(await snapshot(w.orgA)).toEqual(before)
  })

  test.each(['scheduled', 'paused', 'draft', 'verifying'])(
    'stops without changing anything when a post has another destination %s',
    async (other) => {
      const w = await world()
      await post(w.orgA, w.wsA, w.user, [
        { account: w.igA, status: 'scheduled' },
        { account: w.fbA, status: other },
      ])
      const before = await snapshot(w.orgA)

      const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

      expect(run.status).not.toBe(0)
      expect(run.out).toContain('altre destinazioni non ancora finite')
      expect(await snapshot(w.orgA)).toEqual(before)
    },
  )

  test('refuses an account of another agency', async () => {
    const w = await world()
    const before = await snapshot(w.orgB)

    const run = erase({ org: w.orgA, account: w.igB, confirm: 'yes' })

    expect(run.status).not.toBe(0)
    expect(run.out).toContain("è di un'altra agenzia")
    expect(await snapshot(w.orgB)).toEqual(before)
  })

  test('run again after a COMMIT it does nothing', async () => {
    const w = await world()
    expect(erase({ org: w.orgA, account: w.igA, confirm: 'yes' }).status).toBe(0)
    const before = await snapshot(w.orgA)

    const run = erase({ org: w.orgA, account: w.igA, confirm: 'yes' })

    expect(run.status, run.out).toBe(0)
    expect(run.out).toContain('niente da cancellare')
    expect(await snapshot(w.orgA)).toEqual(before)
  })

  test('without the arguments, or with one that is not an id, it stops', async () => {
    const w = await world()
    const before = await snapshot(w.orgA)

    expect(erase({ account: w.igA }).out).toContain('Manca -v org')
    expect(erase({ org: w.orgA }).status).not.toBe(0)
    expect(
      erase({ org: w.orgA, account: "x'; drop table posts; --", confirm: 'yes' }).status,
    ).not.toBe(0)
    expect(await snapshot(w.orgA)).toEqual(before)
  })
})
