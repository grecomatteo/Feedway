import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { seed } from '@app/infrastructure/testing'
import { startApiEnv } from './identity-env.js'
import type { ApiEnv, ErrorJson, Person } from './identity-env.js'

// The client's statistics over HTTP (plan 12b, S3 and S4): the numbers of the client's accounts
// only, «Aggiorna» once every 5 minutes and not above 50% of Meta's usage, the post of another
// client not found, the CSV that a spreadsheet does not run, the choices of the report and of
// the link by permission, and the module turned off.

let env: ApiEnv
let org: { id: string; slug: string }
type Who = 'manager' | 'publisher' | 'editor' | 'viewer'
const people = {} as Record<Who, Person>
const cookies = {} as Record<Who, string>
let forno: string, gino: string
let ig: string, inGino: string
let fornoPost: string, ginoPost: string

const ws = (workspaceId = forno) => `/api/v1/orgs/${org.slug}/workspaces/${workspaceId}`

async function call(who: Who, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) {
  const r = await env.call(method, path, body, { cookie: cookies[who] })
  const text = await r.text()
  return { status: r.status, headers: r.headers, text }
}

type Reply = { status: number; text: string }

async function json<T = unknown>(answer: Promise<Reply>, status = 200): Promise<T> {
  const r = await answer
  expect(r.status, r.text).toBe(status)
  return JSON.parse(r.text) as T
}

const code = (r: { text: string }) => (JSON.parse(r.text) as ErrorJson).error.code

/** A post's statistics of an account, written directly as the collection would. */
async function postStats(accountId: string, metrics: Record<string, number>) {
  const id = randomUUID()
  await env.admin.pool.query(
    `insert into post_stats (id, organization_id, social_account_id, external_media_id,
                             media_type, published_at, permalink, metrics, fetched_at)
     values ($1, $2, $3, $4, 'reel', now() - interval '3 days',
             'https://www.instagram.com/reel/forno/', $5, now() - interval '1 hour')`,
    [id, org.id, accountId, `1790${id.slice(0, 8)}`, JSON.stringify(metrics)],
  )
  return id
}

beforeAll(async () => {
  env = await startApiEnv('insights')
  org = await env.agency()
  for (const key of ['manager', 'publisher', 'editor', 'viewer'] as const)
    people[key] = await env.person(org.id, 'member')
  ;({ forno, gino, ig, inGino } = await seed(env.tdb.runtimeUrl, async (s) => {
    const f = await s.workspace(org.id, { name: 'Forno Luce' })
    const g = await s.workspace(org.id, { name: 'Pizzeria Da Gino' })
    for (const key of Object.keys(people) as Who[]) {
      await s.workspaceMember(org.id, f, people[key].userId, key)
      await s.workspaceMember(org.id, g, people[key].userId, key)
    }
    return {
      forno: f,
      gino: g,
      ig: await s.account(org.id, { platform: 'instagram', workspaceIds: [f] }),
      inGino: await s.account(org.id, { platform: 'instagram', workspaceIds: [g] }),
    }
  }))
  // a name a spreadsheet would run as a formula
  await env.admin.pool.query(`update social_accounts set name = '=HYPERLINK("x")' where id = $1`, [
    ig,
  ])
  // ten days of numbers of the Forno's account, read yesterday
  for (let n = 1; n <= 10; n++)
    await env.admin.pool.query(
      `insert into account_stats_daily (organization_id, social_account_id, day, followers, metrics,
                                        fetched_at)
       values ($1, $2, current_date - $3::int, $4, $5, now() - interval '1 hour')`,
      [org.id, ig, n, 1000 + n, JSON.stringify({ views: 10, total_interactions: 2, likes: 1 })],
    )
  fornoPost = await postStats(ig, { views: 300, total_interactions: 40 })
  ginoPost = await postStats(inGino, { views: 900, total_interactions: 90 })
  for (const key of Object.keys(people) as Who[]) cookies[key] = await env.signIn(people[key])
}, 300_000)

afterAll(async () => {
  await env.stop()
})

interface Insights {
  accounts: { id: string; summary: { numbers: { views: { value: number | null } } } }[]
  topPosts: { id: string }[]
}

describe('reading', () => {
  test('a Viewer reads the numbers of the client’s accounts only', async () => {
    const r = await json<Insights>(call('viewer', 'GET', `${ws()}/insights?period=last_28`))
    expect(r.accounts.map((a) => a.id)).toEqual([ig])
    expect(r.accounts[0]?.summary.numbers.views.value).toBe(100)
    expect(r.topPosts.map((p) => p.id)).toEqual([fornoPost])
  })

  test('«aggiornate alle…» is the last round that went well; one that failed after is told', async () => {
    type Times = { accounts: { status: string; readAt: string | null; failedAt: string | null }[] }
    const at = async (status: string) => {
      await env.admin.pool.query(
        `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                             last_status)
         values ($1, $2, now(), $3)
         on conflict (organization_id, social_account_id) do update
           set last_round_at = excluded.last_round_at, last_status = excluded.last_status`,
        [org.id, ig, status],
      )
      const [state] = (
        await env.admin.pool.query<{ last_round_at: Date }>(
          'select last_round_at from insights_account_state where social_account_id = $1',
          [ig],
        )
      ).rows
      const r = await json<Times>(call('viewer', 'GET', `${ws()}/insights?period=last_28`))
      return { round: state?.last_round_at.toISOString(), account: r.accounts[0] }
    }
    try {
      const failed = await at('unavailable')
      expect(failed.account?.status).toBe('ok')
      expect(failed.account?.readAt).not.toBe(failed.round)
      expect(failed.account?.failedAt).toBe(failed.round)
      // only the history's older days refused: the round's numbers are current
      const history = await at('history_refused')
      expect(history.account?.readAt).toBe(history.round)
      expect(history.account?.failedAt).toBeNull()
      const good = await at('ok')
      expect(good.account?.readAt).toBe(good.round)
      expect(good.account?.failedAt).toBeNull()
    } finally {
      await env.admin.pool.query(
        'delete from insights_account_state where social_account_id = $1',
        [ig],
      )
    }
  })

  // review of the 0.19.0, 2.1.1: the sums of the days kept, said partial, never as the period's
  test('a period that starts before the first day kept says from when', async () => {
    type Partial = {
      firstDay: string
      accounts: { summary: { partialFrom: string | null } }[]
      all: { partialFrom: string | null }
    }
    const first = (
      await env.admin.pool.query<{ day: string }>(`select (current_date - 10)::text as day`)
    ).rows[0]?.day
    const r = await json<Partial>(call('viewer', 'GET', `${ws()}/insights?period=last_28`))
    expect(r.firstDay).toBe(first)
    expect(r.accounts[0]?.summary.partialFrom).toBe(first)
    expect(r.all.partialFrom).toBe(first)
    const week = await json<Partial>(call('viewer', 'GET', `${ws()}/insights?period=last_7`))
    expect(week.accounts[0]?.summary.partialFrom).toBeNull()
    // the older days the history read empty (Meta has nothing there) are not kept days: the
    // period still starts after the first day with numbers (review 0.20.0)
    await env.admin.pool.query(
      `insert into account_stats_daily (organization_id, social_account_id, day, metrics, fetched_at)
       values ($1, $2, current_date - 20, '{}'::jsonb, now())`,
      [org.id, ig],
    )
    try {
      const again = await json<Partial>(call('viewer', 'GET', `${ws()}/insights?period=last_28`))
      expect(again.firstDay).toBe(first)
      expect(again.accounts[0]?.summary.partialFrom).toBe(first)
    } finally {
      await env.admin.pool.query(
        `delete from account_stats_daily where social_account_id = $1 and day = current_date - 20`,
        [ig],
      )
    }
  })

  // review of the 0.19.0, 2.1.5: a period without days after a good round is not a failure
  test('a period without days after a good round is not «lettura non riuscita»', async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
    await env.admin.pool.query(
      `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                           last_status)
       values ($1, $2, now(), 'ok')`,
      [org.id, ig],
    )
    try {
      const r = await json<{ accounts: { status: string; failedAt: string | null }[] }>(
        call('viewer', 'GET', `${ws()}/insights?period=custom&from=${day(200)}&to=${day(180)}`),
      )
      expect(r.accounts[0]).toMatchObject({ status: 'ok', failedAt: null })
    } finally {
      await env.admin.pool.query(
        'delete from insights_account_state where social_account_id = $1',
        [ig],
      )
    }
  })

  // review of the 0.19.0, 2.1.6: opened on one profile, the page still lists them all
  test('the client’s profiles come also when one is asked', async () => {
    const r = await json<{ profiles: { id: string; permissionMissing: boolean }[] }>(
      call('viewer', 'GET', `${ws()}/insights?period=last_28&accounts=${ig}`),
    )
    expect(r.profiles).toEqual([expect.objectContaining({ id: ig, permissionMissing: false })])
  })

  test('an account of another client named in the query is ignored', async () => {
    const r = await json<Insights>(call('viewer', 'GET', `${ws()}/insights?accounts=${inGino}`))
    expect(r.accounts).toEqual([])
    expect(r.topPosts).toEqual([])
  })

  test('a period that ends tomorrow or starts after it ends is refused', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    const future = await call(
      'viewer',
      'GET',
      `${ws()}/insights?period=custom&from=2026-01-01&to=${tomorrow}`,
    )
    expect(future.status, future.text).toBe(422)
    const reversed = await call(
      'viewer',
      'GET',
      `${ws()}/insights?period=custom&from=2026-03-02&to=2026-03-01`,
    )
    expect(reversed.status, reversed.text).toBe(422)
  })

  test('the post of another client is not found, its thumbnail neither', async () => {
    for (const path of [
      `${ws()}/insights/posts/${ginoPost}/refresh`,
      `${ws()}/insights/posts/${ginoPost}/thumbnail`,
    ]) {
      const r = await call('manager', path.endsWith('refresh') ? 'POST' : 'GET', path)
      expect(r.status, `${path}: ${r.text}`).toBe(404)
      expect(code(r)).toBe('NOT_FOUND')
    }
  })

  test('a post of another client has no statistics here', async () => {
    const draft = await json<{ id: string }>(
      call('editor', 'POST', `${ws(gino)}/posts`, { type: 'photo' }),
    )
    const r = await call('viewer', 'GET', `${ws()}/posts/${draft.id}/insights`)
    expect(r.status, r.text).toBe(404)
    const own = await json<{ id: string }>(
      call('editor', 'POST', `${ws()}/posts`, { type: 'photo' }),
    )
    expect(
      await json<{ items: unknown[] }>(call('viewer', 'GET', `${ws()}/posts/${own.id}/insights`)),
    ).toEqual({
      items: [],
    })
  })
})

describe('«Aggiorna ora»', () => {
  test('once every 5 minutes: the second time is a 429 with the minute to try again', async () => {
    const first = await json<{ status: string; refreshAfter: string | null }>(
      call('viewer', 'POST', `${ws()}/insights/refresh`),
    )
    expect(first.status).toBe('queued')
    expect(first.refreshAfter).not.toBeNull()
    const again = await call('manager', 'POST', `${ws()}/insights/refresh`)
    expect(again.status, again.text).toBe(429)
    expect(code(again)).toBe('RATE_LIMITED')
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  test('a post too, on its own clock: 5 minutes from its last reading', async () => {
    const first = await call('viewer', 'POST', `${ws()}/insights/posts/${fornoPost}/refresh`)
    expect(first.status, first.text).toBe(200)
    // the worker read it (the queue keeps one job a post until then)
    await env.admin.pool.query('update post_stats set fetched_at = now() where id = $1', [
      fornoPost,
    ])
    const again = await call('viewer', 'POST', `${ws()}/insights/posts/${fornoPost}/refresh`)
    expect(again.status, again.text).toBe(429)
  })

  test('above 50% of Meta’s usage nothing is asked', async () => {
    await env.admin.pool.query(
      `update social_accounts set usage_app_percent = 75, usage_read_at = now() where id = $1`,
      [inGino],
    )
    try {
      const r = await json<{ status: string }>(
        call('viewer', 'POST', `${ws(gino)}/insights/refresh`),
      )
      expect(r.status).toBe('busy')
    } finally {
      await env.admin.pool.query(
        `update social_accounts set usage_app_percent = null, usage_read_at = null where id = $1`,
        [inGino],
      )
    }
  })
})

describe('the CSV', () => {
  test('a name a spreadsheet would run is written as text', async () => {
    const r = await call('viewer', 'GET', `${ws()}/insights/export.csv?period=last_28`)
    expect(r.status, r.text).toBe(200)
    expect(r.headers.get('content-type')).toContain('text/csv')
    expect(r.headers.get('content-disposition')).toMatch(/Statistiche-.*\.csv/)
    expect(r.text).toContain(`'=HYPERLINK`)
    expect(r.text).not.toMatch(/(^|;)=HYPERLINK/m)
    // Meta's profile_links_taps are the contact buttons, not the link in the bio (point 15)
    expect(r.text.split('\n')[0]).toContain('"Tocchi sui contatti"')
  })

  // review of the 0.19.0, 2.3.2: «'@caiazzaedilizia» with its apostrophe in Excel
  test('an Instagram profile is its username without «@», so without an apostrophe', async () => {
    await env.admin.pool.query(`update social_accounts set username = 'forno.luce' where id = $1`, [
      ig,
    ])
    try {
      const r = await call('viewer', 'GET', `${ws()}/insights/export.csv?period=last_28`)
      expect(r.text).toContain(';"forno.luce";')
      expect(r.text).not.toContain('@forno.luce')
    } finally {
      await env.admin.pool.query(`update social_accounts set username = null where id = $1`, [ig])
    }
  })
})

describe('the choices of the report and of the link', () => {
  const settings = { accounts: [], sections: ['numbers', 'best'], note: 'Ottimo mese' }
  const link = () => ({ enabled: true, accounts: [ig], sections: ['numbers'] })

  test('the report’s: Manager and Publisher; the Editor and the Viewer are refused', async () => {
    await json(call('publisher', 'PUT', `${ws()}/insights/settings`, settings))
    for (const who of ['editor', 'viewer'] as const) {
      const r = await call(who, 'PUT', `${ws()}/insights/settings`, settings)
      expect(r.status, `${who}: ${r.text}`).toBe(403)
    }
    const read = await json<{ report: { note: string }; can: { report: boolean; link: boolean } }>(
      call('viewer', 'GET', `${ws()}/insights/settings`),
    )
    expect(read.report.note).toBe('Ottimo mese')
    expect(read.can).toEqual({ report: false, link: false })
  })

  test('the link’s: only who manages the links; an account of another client is refused', async () => {
    await json(call('manager', 'PUT', `${ws()}/insights/link`, link()))
    const publisher = await call('publisher', 'PUT', `${ws()}/insights/link`, link())
    expect(publisher.status, publisher.text).toBe(403)
    const foreign = await call('manager', 'PUT', `${ws()}/insights/link`, {
      ...link(),
      accounts: [inGino],
    })
    expect(foreign.status, foreign.text).toBe(422)
    const { rows } = await env.admin.pool.query<{ data: Record<string, unknown> }>(
      `select data from audit_log where action = 'insights.link_changed' and organization_id = $1`,
      [org.id],
    )
    expect(rows.map((r) => r.data)).toEqual([{ enabled: true, accounts: 1, sections: ['numbers'] }])
  })

  test('a note longer than 1000 characters is refused', async () => {
    const r = await call('manager', 'PUT', `${ws()}/insights/settings`, {
      ...settings,
      note: 'a'.repeat(1001),
    })
    expect(r.status, r.text).toBe(422)
  })
})

describe('the report', () => {
  test('who sees the client prints it; its names and the note are escaped', async () => {
    const saved = await call('manager', 'PUT', `${ws()}/insights/settings`, {
      accounts: [],
      sections: ['numbers', 'best'],
      note: '<script>alert(1)</script> & co.',
    })
    expect(saved.status, saved.text).toBe(200)
    const r = await call('viewer', 'GET', `/stampa/${org.slug}/${forno}/report?periodo=last_28`)
    expect(r.status, r.text.slice(0, 300)).toBe(200)
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(r.text).toContain('Forno Luce')
    expect(r.text).not.toContain('<script>alert')
    expect(r.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; co.')
    // what Instagram's numbers count, for the client too (points 15 and 16 of the 0.20.0 test)
  })

  // points 15 and 16 of the 0.20.0 test: what Instagram's numbers count, for the client too
  test('an Instagram profile: «Tocchi sui contatti», and its views said of Instagram only', async () => {
    const saved = await call('manager', 'PUT', `${ws()}/insights/settings`, {
      accounts: [ig],
      sections: ['numbers'],
      note: '',
    })
    expect(saved.status, saved.text).toBe(200)
    const r = await call('viewer', 'GET', `/stampa/${org.slug}/${forno}/report?periodo=last_28`)
    expect(r.status, r.text.slice(0, 300)).toBe(200)
    expect(r.text).toContain('Tocchi sui contatti')
    expect(r.text).not.toContain('Clic sul link')
    expect(r.text).toContain('le visualizzazioni sono solo quelle su Instagram')
  })

  test('a profile of another client named in the address is left out', async () => {
    const r = await call(
      'viewer',
      'GET',
      `/stampa/${org.slug}/${forno}/report?periodo=last_28&account=${inGino}`,
    )
    expect(r.status).toBe(200)
    expect(r.text).not.toContain(inGino)
    expect(r.text).not.toContain('Pizzeria Da Gino')
  })

  test('a period that is not one is not found', async () => {
    const r = await call('viewer', 'GET', `/stampa/${org.slug}/${forno}/report?periodo=forever`)
    expect(r.status).toBe(404)
  })
})

describe('the module turned off', () => {
  test('every route of the statistics is not found', async () => {
    await env.admin.pool.query(
      `update organizations set settings = settings || '{"modules":{"insights":false}}' where id = $1`,
      [org.id],
    )
    try {
      for (const [method, path] of [
        ['GET', `${ws()}/insights`],
        ['POST', `${ws()}/insights/refresh`],
        ['GET', `${ws()}/insights/settings`],
        ['GET', `${ws()}/insights/export.csv`],
        ['GET', `/stampa/${org.slug}/${forno}/report`],
      ] as const) {
        const r = await call('manager', method, path)
        expect(r.status, `${method} ${path}`).toBe(404)
      }
    } finally {
      await env.admin.pool.query(
        `update organizations set settings = settings - 'modules' where id = $1`,
        [org.id],
      )
    }
  })
})
