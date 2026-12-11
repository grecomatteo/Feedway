import { afterAll, beforeAll, describe, expect, test } from 'vitest'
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

// The tools of the plan (plan 10 Task M7, spec agenti e MCP §6.5): a calendar pasted in a chat
// checked and shown before anything is created, only the preview of the same conversation
// confirmed, once and in time; the items one by one, «Prepara», who may do what, and another
// agency's ids «not found».

let env: ToolsEnv
beforeAll(async () => {
  env = await startToolsEnv()
})
afterAll(async () => {
  await env.close()
})

const DAY = '2027-06-10'

const rows = (agency: Agency, extra: Body[] = []): Body => ({
  clientId: agency.workspaceId,
  rows: [
    { localDate: DAY, localTime: '18:00', type: 'reel', title: 'Il pane di oggi' },
    { localDate: '2027-06-11', type: 'photo', title: 'Le brioche', note: 'Luce calda' },
    ...extra,
  ],
})

describe('a calendar from the chat', () => {
  test('previewed with its problems, confirmed once: the rows without problems in the plan', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const existing = await call(agent.client, 'create_plan_item', {
      clientId: agency.workspaceId,
      localDate: '2027-06-12',
      type: 'story',
      title: 'Dietro le quinte',
    })
    expect(existing.isError, existing.text).toBe(false)

    const preview = await call(
      agent.client,
      'preview_plan_import',
      rows(agency, [
        { localDate: '2020-01-01', type: 'photo', title: 'Passato' },
        { localDate: '2027-06-12', type: 'story', title: 'dietro le quinte' },
        { localDate: DAY, type: 'reel', title: 'il pane di oggi' },
        { localDate: '2027-13-40', type: 'video', title: '' },
      ]),
    )
    expect(preview.isError, preview.text).toBe(false)
    expect(preview.body).toMatchObject({ ready: 2, withProblems: 4 })
    const out = preview.body['rows'] as Body[]
    expect(out[0]).toMatchObject({
      row: 1,
      ok: true,
      when: 'giovedì 10 giugno 2027, 18:00, ora di Roma',
    })
    expect(out[1]).toMatchObject({ ok: true, when: 'venerdì 11 giugno 2027, tutto il giorno' })
    const codes = (r: Body | undefined) => (r?.['problems'] as Body[]).map((p) => p['code'])
    expect(codes(out[2])).toEqual(['date_past'])
    expect(codes(out[3])).toEqual(['already_in_plan'])
    expect(out[3]).toMatchObject({ sameDay: ['Dietro le quinte'] })
    expect(codes(out[4])).toEqual(['repeated_in_rows'])
    expect(codes(out[5])).toEqual(
      expect.arrayContaining(['invalid_date', 'invalid_type', 'invalid_title']),
    )
    // nothing created by the preview
    const before = await call(agent.client, 'list_plan', {
      clientId: agency.workspaceId,
      from: DAY,
      to: '2027-06-20',
    })
    expect(before.body['items']).toHaveLength(1)

    // a row with problems cannot be named
    const named = await call(agent.client, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
      rows: [3],
    })
    expect(named.body).toMatchObject({ code: 'VALIDATION' })

    const confirmed = await call(agent.client, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
    })
    expect(confirmed.isError, confirmed.text).toBe(false)
    expect(confirmed.body).toMatchObject({
      created: 2,
      items: [
        { localDate: DAY, localTime: '18:00', type: 'reel', title: 'Il pane di oggi' },
        { localDate: '2027-06-11', localTime: null, note: 'Luce calda' },
      ],
      panelUrl: `https://pannello.feedway.test/${agency.organizationId}/piano`,
    })

    // the same call again repeats its answer; the preview with another key is refused
    const repeated = await call(agent.client, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
    })
    expect(repeated.body).toEqual(confirmed.body)
    const again = await call(agent.client, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
      idempotencyKey: 'di-nuovo-1',
    })
    expect(again.body).toMatchObject({ code: 'PREVIEW_USED' })
    const after = await call(agent.client, 'list_plan', {
      clientId: agency.workspaceId,
      from: DAY,
      to: '2027-06-20',
    })
    expect(after.body['items']).toHaveLength(3)
  })

  test('a preview is of its conversation only, and lasts 30 minutes', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const preview = await call(agent.client, 'preview_plan_import', rows(agency))

    // the same person in another chat
    const other = await env.harness.connect({
      organizationId: agency.organizationId,
      user: { id: agent.userId, email: agent.email },
      clientName: 'ChatGPT',
    })
    const otherClient = await clientFor(env, other.accessToken)
    const elsewhere = await call(otherClient, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
    })
    expect(elsewhere.body).toMatchObject({ code: 'PREVIEW_NOT_FOUND' })

    await env.admin.query(
      "update agent_previews set expires_at = now() - interval '1 minute' where id = $1",
      [preview.body['previewId']],
    )
    const late = await call(agent.client, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
    })
    expect(late.body).toMatchObject({ code: 'PREVIEW_EXPIRED' })

    const unknown = await call(agent.client, 'confirm_plan_import', {
      previewId: '01890000-0000-7000-8000-000000000000',
    })
    expect(unknown.body).toMatchObject({ code: 'PREVIEW_NOT_FOUND' })
  })

  test('a connection keeps its newest 5 previews: the oldest go', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const ids: unknown[] = []
    for (let i = 0; i < 6; i += 1)
      ids.push((await call(agent.client, 'preview_plan_import', rows(agency))).body['previewId'])
    const { rows: kept } = await env.admin.query(
      'select 1 from agent_previews where connection_id = (select connection_id from agent_previews where id = $1)',
      [ids[5]],
    )
    expect(kept).toHaveLength(5)
    const oldest = await call(agent.client, 'confirm_plan_import', { previewId: ids[0] })
    expect(oldest.body).toMatchObject({ code: 'PREVIEW_NOT_FOUND' })
    const newest = await call(agent.client, 'confirm_plan_import', { previewId: ids[5] })
    expect(newest.isError, newest.text).toBe(false)
  })

  test('what changed since the preview asks for a new one, nothing half done', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const preview = await call(agent.client, 'preview_plan_import', rows(agency))
    await call(agent.client, 'create_plan_item', {
      clientId: agency.workspaceId,
      localDate: '2027-06-11',
      type: 'photo',
      title: 'Le brioche',
    })
    const confirmed = await call(agent.client, 'confirm_plan_import', {
      previewId: preview.body['previewId'],
    })
    expect(confirmed.body).toMatchObject({ code: 'CONFLICT' })
    const plan = await call(agent.client, 'list_plan', {
      clientId: agency.workspaceId,
      from: DAY,
      to: '2027-06-20',
    })
    expect(plan.body['items']).toHaveLength(1)
  })
})

describe('the items one by one', () => {
  test('created, changed with the version, moved, prepared as a draft «con Claude», removed', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const item = await call(agent.client, 'create_plan_item', {
      clientId: agency.workspaceId,
      localDate: DAY,
      localTime: '09:30',
      type: 'photo',
      title: 'Cornetti',
    })
    expect(item.body).toMatchObject({ version: 1, state: 'to_prepare', postId: null })
    const itemId = item.body['itemId']

    const stale = await call(agent.client, 'update_plan_item', {
      itemId,
      version: 7,
      title: 'Cornetti caldi',
    })
    expect(stale.body).toMatchObject({ code: 'CONFLICT' })
    const changed = await call(agent.client, 'update_plan_item', {
      itemId,
      version: 1,
      title: 'Cornetti caldi',
    })
    expect(changed.body).toMatchObject({ title: 'Cornetti caldi', version: 2 })
    // another day only: the time stays (review 0.20.0)
    const dayOnly = await call(agent.client, 'move_plan_item', {
      itemId,
      version: 2,
      localDate: '2027-06-13',
    })
    expect(dayOnly.body).toMatchObject({ localDate: '2027-06-13', localTime: '09:30', version: 3 })
    const moved = await call(agent.client, 'move_plan_item', {
      itemId,
      version: 3,
      localDate: '2027-06-14',
      localTime: null,
    })
    expect(moved.body).toMatchObject({ localDate: '2027-06-14', localTime: null })

    const prepared = await call(agent.client, 'prepare_plan_items', { itemIds: [itemId, itemId] })
    expect(prepared.isError, prepared.text).toBe(false)
    const [one] = prepared.body['prepared'] as Body[]
    expect(one).toMatchObject({ itemId, clientId: agency.workspaceId, created: true })
    const { rows: posts } = await env.admin.query<{ status: string; agent_via: string }>(
      'select status, agent_via from posts where id = $1',
      [one?.['postId']],
    )
    expect(posts[0]).toEqual({ status: 'draft', agent_via: 'Claude' })
    const twice = await call(agent.client, 'prepare_plan_items', { itemIds: [itemId] })
    expect(twice.body['prepared']).toMatchObject([{ postId: one?.['postId'], created: false }])

    const other = await call(agent.client, 'create_plan_item', {
      clientId: agency.workspaceId,
      localDate: DAY,
      type: 'story',
      title: 'Da togliere',
    })
    const removed = await call(agent.client, 'remove_plan_item', { itemId: other.body['itemId'] })
    expect(removed.body).toEqual({ itemId: other.body['itemId'], removed: true })
  })
})

describe('permissions and isolation', () => {
  test('a Viewer writes nothing; with the plan off in the agency its tools are not there', async () => {
    const agency = await agencyWithClient(env)
    const viewer = await agentOf(env, agency, { role: 'viewer' })
    for (const [tool, args] of [
      ['preview_plan_import', rows(agency)],
      [
        'create_plan_item',
        { clientId: agency.workspaceId, localDate: DAY, type: 'photo', title: 'x' },
      ],
    ] as const) {
      const answer = await call(viewer.client, tool, args)
      expect(answer.isError, `${tool}: ${answer.text}`).toBe(true)
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(answer.body['code'])
    }

    const owner = await agentOf(env, agency)
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{modules,plan}', 'false') where id = $1`,
      [agency.organizationId],
    )
    // the module off: its tools are not offered
    const { tools } = await owner.client.listTools()
    expect(tools.map((t) => t.name)).not.toContain('preview_plan_import')
    await expect(call(owner.client, 'preview_plan_import', rows(agency))).rejects.toThrow(
      /not found/,
    )
  })

  test('another agency’s ids are «not found» (spec §10)', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const other = await agencyWithClient(env)
    const theirs = await agentOf(env, other)
    const theirItem = String(
      (
        await call(theirs.client, 'create_plan_item', {
          clientId: other.workspaceId,
          localDate: DAY,
          type: 'photo',
          title: 'Loro',
        })
      ).body['itemId'],
    )
    const theirPreview = String(
      (await call(theirs.client, 'preview_plan_import', rows(other))).body['previewId'],
    )
    const probes: [string, Body][] = [
      ['list_plan', { clientId: other.workspaceId, from: DAY, to: DAY }],
      ['preview_plan_import', rows(other)],
      ['confirm_plan_import', { previewId: theirPreview }],
      [
        'create_plan_item',
        { clientId: other.workspaceId, localDate: DAY, type: 'photo', title: 'x' },
      ],
      ['update_plan_item', { itemId: theirItem, version: 1, title: 'x' }],
      ['move_plan_item', { itemId: theirItem, version: 1, localDate: DAY }],
      ['remove_plan_item', { itemId: theirItem }],
      ['prepare_plan_items', { itemIds: [theirItem] }],
    ]
    for (const [tool, args] of probes) {
      const answer = await call(agent.client, tool, args)
      expect(answer.body['code'], `${tool}: ${answer.text}`).toMatch(/NOT_FOUND$/)
    }
  })
})
