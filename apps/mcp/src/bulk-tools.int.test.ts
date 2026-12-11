import { randomUUID } from 'node:crypto'
import { createApiToken, runBulkImport } from '@app/application'
import { createTokenService, systemClock, uuidV7Generator } from '@app/infrastructure'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  WHEN,
  agencyWithClient,
  agentOf,
  asSystem,
  call,
  clientFor,
  readyVideo,
  startToolsEnv,
  type Agency,
  type Body,
  type ToolsEnv,
} from '../tests/tools-env.js'

// Programming in bulk through an agent (plan 10 Task M8, spec agenti e MCP §6.6): the rows
// matched and checked in a preview, free slots for the rows without a date, the confirmation
// started as an import of the panel and run by the worker («con Claude» on every post), the
// Owner's daily limit, «Annulla» with the panel's window, and another agency's ids «not found».

let env: ToolsEnv
beforeAll(async () => {
  env = await startToolsEnv()
})
afterAll(async () => {
  await env.close()
})

/** The client's free slots: Wednesday at 10:00. */
async function wednesdaySlot(agency: Agency) {
  await env.admin.query(
    `insert into time_slots (id, organization_id, workspace_id, weekday, local_time)
     values ($1, $2, $3, 3, '10:00')`,
    [randomUUID(), agency.organizationId, agency.workspaceId],
  )
}

async function world(opts: Parameters<typeof agentOf>[2] = {}) {
  const agency = await agencyWithClient(env)
  const agent = await agentOf(env, agency, opts)
  const videos = [
    await readyVideo(env, agency, agent.userId),
    await readyVideo(env, agency, agent.userId),
    await readyVideo(env, agency, agent.userId),
  ]
  return { agency, agent, videos }
}

/** The job «Programma» sent for this import, run as the worker would. */
async function runWorker(importId: unknown) {
  const job = env.sent.find(
    (j) => j.name === 'bulk.import' && (j.data as Body)['bulkImportId'] === importId,
  )
  expect(job, 'bulk.import sent').toBeDefined()
  return runBulkImport(
    env.services,
    job?.data as { organizationId: string; bulkImportId: string; userId: string },
  )
}

/** The connection an agent's import was confirmed through. */
async function connectionOf(importId: string) {
  const { rows } = await env.admin.query<{ id: string }>(
    "select agent->>'connectionId' as id from bulk_imports where id = $1",
    [importId],
  )
  return rows[0]?.id
}

const plan = (agency: Agency, videos: string[], extra: Body = {}): Body => ({
  clientId: agency.workspaceId,
  accounts: ['@forno.luce'],
  after: '2027-06-01',
  rows: [
    { mediaIds: [videos[0]], caption: 'Il pane di oggi', ...WHEN },
    { mediaIds: [videos[1]], caption: 'Le brioche' },
  ],
  ...extra,
})

describe('a month of posts from the chat', () => {
  test('previewed with the free slots and the checks, confirmed, created «con Claude»', async () => {
    const { agency, agent, videos } = await world()
    await wednesdaySlot(agency)
    const preview = await call(
      agent.client,
      'preview_bulk_schedule',
      plan(agency, videos, {
        rows: [
          { mediaIds: [videos[0]], caption: 'Il pane di oggi', ...WHEN },
          { mediaIds: [videos[1]], caption: 'Le brioche' },
          // without accounts of its own nor in common: it stays a draft
          { mediaIds: [videos[2]], accounts: [], localDate: '2027-06-20', localTime: '12:00' },
          // a file that is not there
          { mediaIds: [randomUUID()], ...WHEN },
        ],
      }),
    )
    expect(preview.isError, preview.text).toBe(false)
    expect(preview.body).toMatchObject({ ready: 2, drafts: 1, withProblems: 1 })
    const rows = preview.body['rows'] as Body[]
    expect(rows[0]).toMatchObject({
      row: 1,
      status: 'ready',
      type: 'reel',
      freeSlot: false,
      when: 'giovedì 10 giugno 2027, 18:00, ora di Roma',
      checks: { canSchedule: true },
    })
    // the first Wednesday after 1 June 2027
    expect(rows[1]).toMatchObject({
      status: 'ready',
      localDate: '2027-06-02',
      localTime: '10:00',
      freeSlot: true,
    })
    expect(rows[2]).toMatchObject({ status: 'draft', checks: { canSchedule: false } })
    expect(rows[3]).toMatchObject({
      status: 'problem',
      checks: null,
      problems: [{ code: 'media_not_found' }],
    })
    // nothing created by the preview
    const { rows: none } = await env.admin.query('select 1 from posts where workspace_id = $1', [
      agency.workspaceId,
    ])
    expect(none).toHaveLength(0)

    const problem = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
      rows: [4],
    })
    expect(problem.body).toMatchObject({ code: 'VALIDATION' })

    const confirmed = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
    })
    expect(confirmed.isError, confirmed.text).toBe(false)
    expect(confirmed.body).toMatchObject({
      clientId: agency.workspaceId,
      status: 'pending',
      total: 3,
      done: 0,
      undoUntil: null,
      panelUrl: `https://pannello.feedway.test/${agency.organizationId}/spazi/${agency.slug}/calendario`,
    })
    const importId = confirmed.body['importId']
    const { rows: imports } = await env.admin.query<{ source: string; agent: unknown }>(
      'select source, agent from bulk_imports where id = $1',
      [importId],
    )
    expect(imports[0]?.source).toBe('agent')
    expect(imports[0]?.agent).toMatchObject({ via: 'Claude' })

    await runWorker(importId)
    const read = await call(agent.client, 'get_bulk_import', {
      clientId: agency.workspaceId,
      importId,
    })
    expect(read.body).toMatchObject({
      status: 'done',
      done: 3,
      summary: { scheduled: 2, drafts: 1, failed: 0 },
      rows: [
        { row: 1, status: 'scheduled' },
        { row: 2, status: 'scheduled' },
        { row: 3, status: 'draft', reason: 'blocked', codes: ['no_destinations'] },
      ],
    })
    expect(read.body['undoUntil']).not.toBeNull()
    const posts = await env.admin.query<{ status: string; agent_via: string | null; id: string }>(
      'select id, status, agent_via from posts where workspace_id = $1',
      [agency.workspaceId],
    )
    expect(posts.rows).toHaveLength(3)
    expect(posts.rows.every((p) => p.agent_via === 'Claude')).toBe(true)
    const log = await env.admin.query<{ source: string; data: Body }>(
      `select source, data from audit_log where action = 'post.scheduled' and entity_id = any($1)`,
      [posts.rows.map((p) => p.id)],
    )
    expect(log.rows).toHaveLength(2)
    expect(log.rows.every((r) => r.source === 'mcp' && r.data['via'] === 'Claude')).toBe(true)

    // «Annulla» right after: the posts deleted
    const undone = await call(agent.client, 'undo_bulk_import', {
      clientId: agency.workspaceId,
      importId,
    })
    expect(undone.isError, undone.text).toBe(false)
    expect(undone.body).toMatchObject({ status: 'undone', summary: { removed: 3 } })
  })

  test('the preview once, and «Annulla» only in its window', async () => {
    const { agency, agent, videos } = await world()
    await wednesdaySlot(agency)
    const preview = await call(agent.client, 'preview_bulk_schedule', plan(agency, videos))
    const confirmed = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
    })
    const again = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
      idempotencyKey: 'di-nuovo-1',
    })
    expect(again.body).toMatchObject({ code: 'PREVIEW_USED' })

    const importId = confirmed.body['importId']
    await runWorker(importId)
    await env.admin.query(
      "update bulk_imports set finished_at = now() - interval '3 minutes' where id = $1",
      [importId],
    )
    const late = await call(agent.client, 'undo_bulk_import', {
      clientId: agency.workspaceId,
      importId,
    })
    expect(late.body).toMatchObject({ code: 'CONFLICT' })
  })

  test('a client without time slots says so for the rows without a date', async () => {
    const { agency, agent, videos } = await world()
    const preview = await call(agent.client, 'preview_bulk_schedule', plan(agency, videos))
    expect(preview.body).toMatchObject({ ready: 1, withProblems: 1 })
    expect((preview.body['rows'] as Body[])[1]).toMatchObject({
      status: 'problem',
      problems: [
        {
          code: 'no_time_slots',
          message: 'Questo cliente non ha fasce orarie: indica giorno e ora',
        },
      ],
    })
  })
})

describe('limits and permissions', () => {
  test('the Owner’s daily limit counts the rows to schedule', async () => {
    const { agency, agent, videos } = await world()
    await wednesdaySlot(agency)
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{agents}',
         coalesce(settings->'agents', '{}'::jsonb) || '{"dailyPostLimit": 1}'::jsonb) where id = $1`,
      [agency.organizationId],
    )
    const preview = await call(agent.client, 'preview_bulk_schedule', plan(agency, videos))
    expect(preview.body).toMatchObject({ ready: 2, agentPostsLeftToday: 1 })
    const refused = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
    })
    expect(refused.body).toMatchObject({ code: 'LIMIT_REACHED' })
    // one row fits
    const one = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
      rows: [1],
    })
    expect(one.isError, one.text).toBe(false)
    expect(one.body).toMatchObject({ total: 1 })
  })

  test('the imports still on their way count: a second confirmation past the limit is refused', async () => {
    const { agency, agent, videos } = await world()
    await wednesdaySlot(agency)
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{agents}',
         coalesce(settings->'agents', '{}'::jsonb) || '{"dailyPostLimit": 2}'::jsonb) where id = $1`,
      [agency.organizationId],
    )
    const first = await call(agent.client, 'preview_bulk_schedule', plan(agency, videos))
    const second = await call(
      agent.client,
      'preview_bulk_schedule',
      plan(agency, videos, { rows: [{ mediaIds: [videos[2]], ...WHEN }] }),
    )
    const confirmed = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: first.body['previewId'],
    })
    expect(confirmed.isError, confirmed.text).toBe(false)
    // the worker has not run yet: its two rows count all the same
    const refused = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: second.body['previewId'],
    })
    expect(refused.body).toMatchObject({ code: 'LIMIT_REACHED' })
  })

  test('the limit holds where the worker schedules, and a revoked connection stops its rows', async () => {
    const { agency, agent, videos } = await world()
    await wednesdaySlot(agency)
    const limit = (n: number) =>
      asSystem(
        env,
        `update organizations set settings = jsonb_set(settings, '{agents}',
           coalesce(settings->'agents', '{}'::jsonb) || jsonb_build_object('dailyPostLimit', $2::int)) where id = $1`,
        [agency.organizationId, n],
      )
    const preview = await call(agent.client, 'preview_bulk_schedule', plan(agency, videos))
    const confirmed = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: preview.body['previewId'],
    })
    // the Owner lowers the limit before the worker runs: one row goes, the other stays a draft
    await limit(1)
    await runWorker(confirmed.body['importId'])
    const read = await call(agent.client, 'get_bulk_import', {
      clientId: agency.workspaceId,
      importId: confirmed.body['importId'],
    })
    expect(read.body).toMatchObject({
      summary: { scheduled: 1, drafts: 1 },
      rows: [{ status: 'scheduled' }, { status: 'draft', reason: 'limit_reached' }],
    })

    await limit(100)
    const next = await call(agent.client, 'preview_bulk_schedule', plan(agency, videos))
    const started = await call(agent.client, 'confirm_bulk_schedule', {
      previewId: next.body['previewId'],
    })
    await env.admin.query(
      "update agent_connections set revoked_at = now(), revoked_reason = 'panel' where id = $1",
      [await connectionOf(String(started.body['importId']))],
    )
    await runWorker(started.body['importId'])
    const { rows } = await env.admin.query<{ rows: { outcome: Body | null }[] }>(
      'select rows from bulk_imports where id = $1',
      [started.body['importId']],
    )
    expect(rows[0]?.rows.map((r) => r.outcome)).toEqual([
      { status: 'failed', code: 'agent_revoked' },
      { status: 'failed', code: 'agent_revoked' },
    ])
  })

  test('with a personal token the rows run while the token does, and stop once it is revoked (plan 10 Task M9)', async () => {
    const { agency, agent, videos } = await world()
    await wednesdaySlot(agency)
    const now = new Date()
    const made = await createApiToken(
      {
        uow: env.harness.uow,
        clock: systemClock,
        ids: uuidV7Generator,
        tokens: createTokenService(),
      },
      { id: agent.userId },
      {
        id: 'sessione',
        userId: agent.userId,
        createdAt: now,
        expiresAt: now,
        updatedAt: now,
        ipAddress: null,
        userAgent: null,
        authMethod: 'password',
        reauthenticatedAt: now,
      },
      {
        organizationId: agency.organizationId,
        name: 'n8n',
        scopes: ['read', 'drafts', 'schedule'],
        expiresInDays: 30,
      },
      { ip: null },
    )
    const client = await clientFor(env, made.token)
    const confirm = async () => {
      const preview = await call(client, 'preview_bulk_schedule', plan(agency, videos))
      const confirmed = await call(client, 'confirm_bulk_schedule', {
        previewId: preview.body['previewId'],
      })
      expect(confirmed.isError, JSON.stringify(confirmed.body)).toBe(false)
      return String(confirmed.body['importId'])
    }
    const outcomes = async (importId: string) => {
      const { rows } = await env.admin.query<{ rows: { outcome: Body | null }[] }>(
        'select rows from bulk_imports where id = $1',
        [importId],
      )
      return rows[0]?.rows.map((r) => r.outcome?.['status'] ?? r.outcome?.['code'])
    }

    const first = await confirm()
    await runWorker(first)
    expect(await outcomes(first)).toEqual(['scheduled', 'scheduled'])

    const second = await confirm()
    await env.admin.query(
      "update api_tokens set revoked_at = now(), revoked_reason = 'panel' where id = $1",
      [made.item.id],
    )
    await runWorker(second)
    expect(await outcomes(second)).toEqual(['failed', 'failed'])
    await client.close()
  })

  test('an Editor may not schedule in bulk, as in the panel', async () => {
    const agency = await agencyWithClient(env)
    const editor = await agentOf(env, agency, { role: 'editor' })
    const video = await readyVideo(env, agency, editor.userId)
    const refused = await call(editor.client, 'preview_bulk_schedule', plan(agency, [video, video]))
    expect(refused.body).toMatchObject({ code: 'FORBIDDEN' })
  })

  test('another agency’s ids are «not found» (spec §10)', async () => {
    const { agency, agent, videos } = await world()
    const other = await world()
    await wednesdaySlot(other.agency)
    const theirPreview = await call(
      other.agent.client,
      'preview_bulk_schedule',
      plan(other.agency, other.videos),
    )
    const theirImport = await call(other.agent.client, 'confirm_bulk_schedule', {
      previewId: theirPreview.body['previewId'],
    })
    const theirs = { clientId: other.agency.workspaceId, importId: theirImport.body['importId'] }
    const probes: [string, Body][] = [
      ['preview_bulk_schedule', plan(other.agency, other.videos)],
      ['confirm_bulk_schedule', { previewId: theirPreview.body['previewId'] }],
      ['get_bulk_import', theirs],
      ['undo_bulk_import', theirs],
      // our client, their import
      ['get_bulk_import', { ...theirs, clientId: agency.workspaceId }],
      ['undo_bulk_import', { ...theirs, clientId: agency.workspaceId }],
    ]
    for (const [tool, args] of probes) {
      const answer = await call(agent.client, tool, args)
      expect(answer.body['code'], `${tool}: ${answer.text}`).toMatch(/NOT_FOUND$/)
    }
    // their files in our client: rows that cannot be made, not an error
    const mixed = await call(agent.client, 'preview_bulk_schedule', {
      ...plan(agency, videos),
      rows: [{ mediaIds: [other.videos[0]], ...WHEN }],
    })
    expect(mixed.body).toMatchObject({ withProblems: 1 })
  })
})
