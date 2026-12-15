import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { seed } from '@app/infrastructure/testing'
import {
  agencyWithClient,
  agentOf,
  asSystem,
  call,
  clientFor,
  startToolsEnv,
  type Agency,
  type Body,
  type ToolsEnv,
} from '../tests/tools-env.js'

// The statistics' tools (plan 12b, Task S5) end to end: the numbers the panel shows, with its
// permission, its clients and the module on; «Aggiorna ora» once every 5 minutes and never above
// 50% of Meta's usage; the CSV a spreadsheet does not run; nothing of another client or agency.

let env: ToolsEnv
let agency: Agency
let other: Agency
let otherClient: string
let fornoPost: string
let otherClientPost: string
let otherAgencyPost: string

type Agent = Awaited<ReturnType<typeof agentOf>>
let owner: Agent
let viewer: Agent

/** A post's statistics of an account, written directly as the collection would. */
async function postStats(organizationId: string, accountId: string, metrics: Body) {
  const id = randomUUID()
  await env.admin.query(
    `insert into post_stats (id, organization_id, social_account_id, external_media_id,
                             media_type, published_at, permalink, metrics, fetched_at)
     values ($1, $2, $3, $4, 'reel', now() - interval '3 days',
             'https://www.instagram.com/reel/forno/', $5, now() - interval '1 hour')`,
    [id, organizationId, accountId, `1790${id.slice(0, 8)}`, JSON.stringify(metrics)],
  )
  return id
}

const errorOf = (r: { isError: boolean; body: Body }) => {
  expect(r.isError).toBe(true)
  return r.body
}

beforeAll(async () => {
  env = await startToolsEnv()
  agency = await agencyWithClient(env)
  other = await agencyWithClient(env)
  // a client of the same agency, with its own account
  const ginoAccount = await seed(env.tdb.runtimeUrl, async (s) => {
    otherClient = await s.workspace(agency.organizationId, { name: 'Pizzeria Da Gino' })
    return s.account(agency.organizationId, { platform: 'instagram', workspaceIds: [otherClient] })
  })
  // a name a spreadsheet would run as a formula
  await env.admin.query(`update social_accounts set name = '=HYPERLINK("x")' where id = $1`, [
    agency.facebook,
  ])
  for (let n = 1; n <= 10; n++)
    await env.admin.query(
      `insert into account_stats_daily (organization_id, social_account_id, day, followers,
                                        metrics, fetched_at)
       values ($1, $2, current_date - $3::int, $4, $5, now() - interval '1 hour')`,
      [
        agency.organizationId,
        agency.instagram,
        n,
        1000 + n,
        JSON.stringify({ views: 10, total_interactions: 2, likes: 1 }),
      ],
    )
  fornoPost = await postStats(agency.organizationId, agency.instagram, {
    views: 300,
    total_interactions: 40,
  })
  await postStats(agency.organizationId, agency.instagram, { views: 900, total_interactions: 5 })
  otherClientPost = await postStats(agency.organizationId, ginoAccount, { views: 50 })
  otherAgencyPost = await postStats(other.organizationId, other.instagram, { views: 70 })
  // a queue that takes the job, as pg-boss does when none of the account is waiting
  env.services.queue = {
    send: (name, data) => {
      env.sent.push({ name, data })
      return Promise.resolve(randomUUID())
    },
  }
  owner = await agentOf(env, agency)
  viewer = await agentOf(env, agency, { role: 'viewer' })
}, 300_000)

afterAll(async () => {
  await env.close()
})

interface Numbers {
  value: number | null
}

describe('reading', () => {
  test('get_insights: the client’s accounts, numbers, change and days, with Meta’s note', async () => {
    const r = await call(viewer.client, 'get_insights', {
      clientId: agency.workspaceId,
      period: 'last_28',
    })
    expect(r.isError, r.text).toBe(false)
    const accounts = r.body['accounts'] as {
      accountId: string
      status: string
      numbers: Record<string, Numbers>
      series: { days: string[] }
    }[]
    expect(accounts.map((a) => a.accountId).sort()).toEqual(
      [agency.instagram, agency.facebook].sort(),
    )
    const ig = accounts.find((a) => a.accountId === agency.instagram)
    expect(ig?.status).toBe('ok')
    expect(ig?.numbers['views']?.value).toBe(100)
    expect(ig?.numbers['followers']?.value).toBe(1001)
    expect(ig?.series.days).toHaveLength(28)
    expect(r.body['notes']).toEqual(
      expect.arrayContaining([expect.stringContaining('48 ore di ritardo')]),
    )
    const { rows } = await env.admin.query<{ slug: string }>(
      'select slug from organizations where id = $1',
      [agency.organizationId],
    )
    expect(r.body['panelUrl']).toBe(
      `https://pannello.feedway.test/${rows[0]?.slug ?? ''}/spazi/${agency.slug}/statistiche`,
    )
  })

  // point 7 of the 0.20.0 test: the MCP process reaches no Meta, so the worker reads the reach
  test('get_insights: a reach Feedway lacks is asked to the worker, and the agent is told', async () => {
    await env.admin.query(
      `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                           last_status)
       values ($1, $2, now(), 'ok')`,
      [agency.organizationId, agency.instagram],
    )
    try {
      const before = env.sent.length
      const r = await call(viewer.client, 'get_insights', {
        clientId: agency.workspaceId,
        period: 'last_7',
        accountIds: [agency.instagram],
      })
      expect(r.isError, r.text).toBe(false)
      const ig = (r.body['accounts'] as { numbers: Record<string, Numbers> }[])[0]
      expect(ig?.numbers['reach']?.value).toBeNull()
      const jobs = env.sent.slice(before)
      expect(jobs).toEqual([
        {
          name: 'insights.account',
          data: {
            organizationId: agency.organizationId,
            accountId: agency.instagram,
            mode: 'totals',
            spans: [
              expect.objectContaining({ from: expect.any(String) as unknown }),
              expect.objectContaining({ from: expect.any(String) as unknown }),
            ],
          },
        },
      ])
      expect(r.body['notes']).toEqual(
        expect.arrayContaining([expect.stringContaining('Richiama get_insights')]),
      )
    } finally {
      await env.admin.query('delete from insights_account_state where social_account_id = $1', [
        agency.instagram,
      ])
    }
  })

  // review of #489: a period Meta refused is not asked again at every call for 6 hours
  test('get_insights: after a failed attempt the reach is «not available», not asked again', async () => {
    await env.admin.query(
      `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                           last_status)
       values ($1, $2, now(), 'ok')`,
      [agency.organizationId, agency.instagram],
    )
    const ask = () =>
      call(viewer.client, 'get_insights', {
        clientId: agency.workspaceId,
        period: 'last_7',
        accountIds: [agency.instagram],
      })
    try {
      // the first call asks; the worker's refusal leaves an empty row for each span
      const first = env.sent.length
      await ask()
      const job = env.sent[first]?.data as { spans: { from: string; to: string }[] }
      for (const span of job.spans)
        await env.admin.query(
          `insert into account_stats_period (organization_id, social_account_id, period, from_day,
                                             to_day, metrics, fetched_at)
           values ($1, $2, 'custom', $3, $4, '{}'::jsonb, now() - interval '1 hour')`,
          [agency.organizationId, agency.instagram, span.from, span.to],
        )
      const before = env.sent.length
      const r = await ask()
      expect(r.isError, r.text).toBe(false)
      expect(env.sent.length).toBe(before)
      expect(r.body['notes']).toEqual(
        expect.arrayContaining([expect.stringContaining('Copertura null')]),
      )
      expect(r.body['notes']).not.toEqual(
        expect.arrayContaining([expect.stringContaining('Richiama get_insights')]),
      )
      // after 6 hours it is asked again
      await env.admin.query(
        `update account_stats_period set fetched_at = now() - interval '7 hours'
         where social_account_id = $1`,
        [agency.instagram],
      )
      await ask()
      expect(env.sent.slice(before).map((j) => j.name)).toEqual(['insights.account'])
    } finally {
      await env.admin.query('delete from account_stats_period where social_account_id = $1', [
        agency.instagram,
      ])
      await env.admin.query('delete from insights_account_state where social_account_id = $1', [
        agency.instagram,
      ])
    }
  })

  test('get_insights: the views and the contact taps of Instagram say what they count', async () => {
    const r = await call(viewer.client, 'get_insights', { clientId: agency.workspaceId })
    const ig = (r.body['accounts'] as { numbers: Record<string, Numbers> }[])[0]
    expect(ig?.numbers).toHaveProperty('contactTaps')
    expect(ig?.numbers).not.toHaveProperty('linkClicks')
    expect(r.body['notes']).toEqual(
      expect.arrayContaining([
        expect.stringContaining('solo quelle su Instagram'),
        expect.stringContaining('Meta non dà i clic sul link in biografia'),
      ]),
    )
  })

  test('a period that ends after today, or custom without its days, is refused', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    const future = await call(viewer.client, 'get_insights', {
      clientId: agency.workspaceId,
      from: '2026-01-01',
      to: tomorrow,
    })
    expect(errorOf(future)['code']).toBe('VALIDATION')
    const half = await call(viewer.client, 'get_insights', {
      clientId: agency.workspaceId,
      period: 'custom',
      from: '2026-01-01',
    })
    expect(errorOf(half)['code']).toBe('VALIDATION')
  })

  test('get_top_posts: by views or interactions, as many as asked, of this client only', async () => {
    const byViews = await call(viewer.client, 'get_top_posts', {
      clientId: agency.workspaceId,
      order: 'views',
      limit: 1,
    })
    expect(byViews.isError, byViews.text).toBe(false)
    const posts = byViews.body['posts'] as { statsId: string; numbers: Record<string, number> }[]
    expect(posts).toHaveLength(1)
    expect(posts[0]?.numbers['views']).toBe(900)
    const byInteractions = await call(viewer.client, 'get_top_posts', {
      clientId: agency.workspaceId,
    })
    const ids = (byInteractions.body['posts'] as { statsId: string }[]).map((p) => p.statsId)
    expect(ids[0]).toBe(fornoPost)
    expect(ids).not.toContain(otherClientPost)
    expect(ids).not.toContain(otherAgencyPost)
  })

  test('get_post_insights: a post of the account by statsId; postId and statsId never together', async () => {
    const r = await call(viewer.client, 'get_post_insights', {
      clientId: agency.workspaceId,
      statsId: fornoPost,
    })
    expect(r.isError, r.text).toBe(false)
    const items = r.body['items'] as { statsId: string; numbers: Record<string, number> }[]
    expect(items).toEqual([
      expect.objectContaining({ statsId: fornoPost, numbers: { views: 300, interactions: 40 } }),
    ])
    const both = await call(viewer.client, 'get_post_insights', {
      clientId: agency.workspaceId,
      statsId: fornoPost,
      postId: randomUUID(),
    })
    expect(errorOf(both)['code']).toBe('VALIDATION')
    const unknown = await call(viewer.client, 'get_post_insights', {
      clientId: agency.workspaceId,
      postId: randomUUID(),
    })
    expect(errorOf(unknown)['code']).toBe('NOT_FOUND')
  })
})

describe('«Aggiorna ora»', () => {
  test('once every 5 minutes: the second time answers when to try again', async () => {
    const before = env.sent.length
    const first = await call(viewer.client, 'refresh_insights', { clientId: agency.workspaceId })
    expect(first.isError, first.text).toBe(false)
    expect(first.body['status']).toBe('queued')
    expect(env.sent.slice(before).map((j) => j.name)).toContain('insights.account')
    const sent = env.sent.length
    const second = await call(viewer.client, 'refresh_insights', { clientId: agency.workspaceId })
    expect(second.body['status']).toBe('too_soon')
    expect((second.body['retryAt'] as { iso: string }).iso > new Date().toISOString()).toBe(true)
    expect(env.sent.length).toBe(sent)
  })

  test('a post too, on its own clock: 5 minutes from its last reading', async () => {
    const first = await call(viewer.client, 'refresh_insights', {
      clientId: agency.workspaceId,
      statsId: fornoPost,
    })
    expect(first.body['status']).toBe('queued')
    await env.admin.query('update post_stats set fetched_at = now() where id = $1', [fornoPost])
    const second = await call(viewer.client, 'refresh_insights', {
      clientId: agency.workspaceId,
      statsId: fornoPost,
    })
    expect(second.body['status'], second.text).toBe('too_soon')
    expect(second.body['retryAt']).not.toBeNull()
  })

  test('above 50% of Meta’s usage nothing is asked', async () => {
    const post = await postStats(agency.organizationId, agency.instagram, { views: 1 })
    await env.admin.query('update post_stats set fetched_at = null where id = $1', [post])
    await env.admin.query(
      `update social_accounts set usage_app_percent = 75, usage_read_at = now() where id = $1`,
      [agency.instagram],
    )
    try {
      const sent = env.sent.length
      const r = await call(viewer.client, 'refresh_insights', {
        clientId: agency.workspaceId,
        statsId: post,
      })
      expect(r.body['status']).toBe('busy')
      expect(r.body['retryAt']).toBeNull()
      expect(env.sent.length).toBe(sent)
    } finally {
      await env.admin.query(
        `update social_accounts set usage_app_percent = null, usage_read_at = null where id = $1`,
        [agency.instagram],
      )
    }
  })
})

describe('export_insights', () => {
  test('the CSV with the cells a spreadsheet would run neutralized, and the report’s link', async () => {
    const r = await call(viewer.client, 'export_insights', {
      clientId: agency.workspaceId,
      period: 'last_7',
      sections: ['numbers', 'best'],
    })
    expect(r.isError, r.text).toBe(false)
    const csv = r.body['csv'] as string
    expect(csv.startsWith('"Giorno";')).toBe(true)
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).not.toMatch(/(^|;)"?=HYPERLINK/m)
    expect(r.body['truncated']).toBe(false)
    const url = new URL(r.body['reportUrl'] as string)
    expect(url.origin).toBe('https://pannello.feedway.test')
    expect(url.pathname).toMatch(new RegExp(`^/stampa/[^/]+/${agency.slug}/report$`))
    expect(url.searchParams.get('periodo')).toBe('last_7')
    expect(url.searchParams.get('sezioni')).toBe('numbers,best')
    // the report shows the accounts of the CSV, not the last ones saved in the panel
    expect(url.searchParams.get('account')?.split(',').sort()).toEqual(
      [agency.instagram, agency.facebook].sort(),
    )
    const custom = await call(viewer.client, 'export_insights', {
      clientId: agency.workspaceId,
      from: '2026-11-01',
      to: '2026-11-07',
      accountIds: [agency.instagram],
    })
    const customUrl = new URL(custom.body['reportUrl'] as string)
    expect(customUrl.searchParams.get('da')).toBe('2026-11-01')
    expect(customUrl.searchParams.get('a')).toBe('2026-11-07')
    expect(customUrl.searchParams.get('account')).toBe(agency.instagram)
    expect(customUrl.searchParams.get('periodo')).toBeNull()
  })
})

describe('who may and isolation (spec §10)', () => {
  const tools = [
    ['get_insights', {}],
    ['get_top_posts', {}],
    ['get_post_insights', { postId: randomUUID() }],
    ['refresh_insights', {}],
    ['export_insights', {}],
  ] as const

  test('a member who does not see the client gets «not found» from every tool', async () => {
    const person = await env.harness.person(agency.organizationId, 'member')
    const agent = await env.harness.connect({ organizationId: agency.organizationId, user: person })
    const client = await clientFor(env, agent.accessToken)
    for (const [name, args] of tools) {
      const r = await call(client, name, { clientId: agency.workspaceId, ...args })
      expect(errorOf(r)['code'], name).toBe('NOT_FOUND')
    }
  })

  test('another agency’s client, or a post of another client or agency, is «not found»', async () => {
    for (const [name, args] of tools) {
      const r = await call(owner.client, name, { clientId: other.workspaceId, ...args })
      expect(errorOf(r)['code'], name).toBe('NOT_FOUND')
    }
    for (const statsId of [otherClientPost, otherAgencyPost]) {
      for (const name of ['get_post_insights', 'refresh_insights']) {
        const r = await call(owner.client, name, { clientId: agency.workspaceId, statsId })
        expect(errorOf(r)['code'], `${name} ${statsId}`).toBe('NOT_FOUND')
      }
    }
  })

  test('with the module off the tools are not served', async () => {
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{modules,insights}', 'false')
       where id = $1`,
      [agency.organizationId],
    )
    try {
      const client = await clientFor(env, owner.accessToken)
      const { tools: listed } = await client.listTools()
      expect(listed.map((t) => t.name)).not.toContain('get_insights')
      for (const [name, args] of tools)
        await expect(
          client.callTool({ name, arguments: { clientId: agency.workspaceId, ...args } }),
          name,
        ).rejects.toThrow(`Tool ${name} not found`)
    } finally {
      await asSystem(
        env,
        `update organizations set settings = settings #- '{modules,insights}' where id = $1`,
        [agency.organizationId],
      )
    }
  })
})
