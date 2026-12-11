import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { seed } from '@app/infrastructure/testing'
import {
  WHEN,
  agencyWithClient,
  agentOf,
  asSystem,
  call,
  readyVideo,
  startToolsEnv,
  type Agency,
  type Body,
  type ToolsEnv,
} from '../tests/tools-env.js'

// The tools of the posts (plan 10 Task M6, spec agenti e MCP §6.4) through the official client
// against the real server: a draft from the chat, scheduling with the checks of the panel, the
// version of every change, the Owner's daily limit, «con Claude» on the post and in the log, who
// may do what, and another agency's ids «not found».

let env: ToolsEnv
beforeAll(async () => {
  env = await startToolsEnv()
})
afterAll(async () => {
  await env.close()
})

/** An agency with its client, an Owner's agent and a ready video. */
async function world(opts: Parameters<typeof agentOf>[2] = {}) {
  const agency = await agencyWithClient(env)
  const agent = await agentOf(env, agency, opts)
  const video = await readyVideo(env, agency, agent.userId)
  return { agency, agent, video }
}

const reel = (agency: Agency, video: string, extra: Body = {}): Body => ({
  clientId: agency.workspaceId,
  type: 'reel',
  mediaIds: [video],
  caption: 'Il pane di oggi',
  accounts: ['@forno.luce'],
  ...WHEN,
  ...extra,
})

const auditOf = async (postId: string) =>
  (
    await env.admin.query<{ action: string; source: string; data: Record<string, unknown> }>(
      'select action, source, data from audit_log where entity_id = $1 order by created_at',
      [postId],
    )
  ).rows

async function countPosts(workspaceId: string): Promise<number> {
  const { rows } = await env.admin.query<{ n: string }>(
    'select count(*) as n from posts where workspace_id = $1',
    [workspaceId],
  )
  return Number(rows[0]?.n ?? 0)
}

describe('a post from the chat', () => {
  test('a draft with its checks, its link and «con Claude»; then scheduled', async () => {
    const { agency, agent, video } = await world()
    const draft = await call(agent.client, 'create_post_draft', reel(agency, video))
    expect(draft.isError, draft.text).toBe(false)
    expect(draft.body).toMatchObject({
      clientId: agency.workspaceId,
      status: 'draft',
      version: 1,
      type: 'reel',
      caption: 'Il pane di oggi',
      destinations: [{ accountId: agency.instagram, status: 'draft' }],
      agentVia: 'Claude',
      when: {
        localDate: WHEN.localDate,
        localTime: WHEN.localTime,
        text: 'giovedì 10 giugno 2027, 18:00, ora di Roma',
      },
      checks: { canSchedule: true },
    })
    const postId = String(draft.body['postId'])
    expect(draft.body['panelUrl']).toBe(
      `https://pannello.feedway.test/${agency.organizationId}/spazi/${agency.slug}/post/${postId}`,
    )

    const before = env.sent.length
    const scheduled = await call(agent.client, 'schedule_post', {
      clientId: agency.workspaceId,
      postId,
      version: 1,
    })
    expect(scheduled.isError, scheduled.text).toBe(false)
    expect(scheduled.body).toMatchObject({
      status: 'scheduled',
      scheduled: true,
      checks: null,
      agentVia: 'Claude',
      agentPostsLeftToday: 99,
    })
    // the publishing's first step goes after the commit, as from the panel
    expect(env.sent.slice(before).map((j) => j.name)).toContain('target.prepare')
    const log = await auditOf(postId)
    expect(log.map((e) => e.action)).toEqual(['post.created', 'post.scheduled'])
    for (const entry of log) {
      expect(entry.source).toBe('mcp')
      expect(entry.data['via']).toBe('Claude')
    }
    // Owner and Admin can be told (D-143.4): the scheduling, not the draft
    const events = await env.admin.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events where type = 'agent.posts_scheduled' and payload->>'postId' = $1`,
      [postId],
    )
    expect(events.rows.map((e) => e.payload)).toEqual([
      { postId, workspaceId: agency.workspaceId, userId: agent.userId },
    ])
  })

  test('created and scheduled in one step; a check that blocks leaves a draft and says why', async () => {
    const { agency, agent, video } = await world()
    const done = await call(agent.client, 'schedule_post', { newPost: reel(agency, video) })
    expect(done.body).toMatchObject({ status: 'scheduled', scheduled: true })

    const blocked = await call(agent.client, 'schedule_post', {
      newPost: reel(agency, video, { accounts: undefined }),
    })
    expect(blocked.isError, blocked.text).toBe(false)
    expect(blocked.body).toMatchObject({ status: 'draft', scheduled: false })
    const checks = blocked.body['checks'] as { canSchedule: boolean; problems: Body[] }
    expect(checks.canSchedule).toBe(false)
    expect(checks.problems[0]).toMatchObject({
      level: 'block',
      code: 'no_destinations',
      title: 'Nessun account scelto',
    })
  })

  test('accounts by name, all of them, or one that is not the client’s', async () => {
    const { agency, agent, video } = await world()
    const both = await call(agent.client, 'create_post_draft', {
      ...reel(agency, video),
      accounts: ['Forno Luce Pagina', '@FORNO.LUCE'],
    })
    expect((both.body['destinations'] as Body[]).map((d) => d['accountId']).sort()).toEqual(
      [agency.instagram, agency.facebook].sort(),
    )
    const all = await call(agent.client, 'create_post_draft', {
      ...reel(agency, video),
      accounts: undefined,
      allAccounts: true,
    })
    expect(all.body['destinations']).toHaveLength(2)
    const unknown = await call(agent.client, 'create_post_draft', {
      ...reel(agency, video),
      accounts: ['@altro.profilo'],
    })
    expect(unknown.body).toMatchObject({ code: 'VALIDATION' })
    expect(String(unknown.body['message'])).toContain('list_accounts')
  })

  test('a name is matched among the accounts list_accounts shows, «@» among usernames', async () => {
    const { agency, agent, video } = await world()
    // the prova of 0.17.0: an old account of the client, disconnected, with the same username,
    // and a Page whose name is the username
    const old = await seed(env.tdb.runtimeUrl, (s) =>
      s.account(agency.organizationId, {
        platform: 'instagram',
        workspaceIds: [agency.workspaceId],
      }),
    )
    await env.admin.query(
      "update social_accounts set username = 'forno.luce', active = false where id = $1",
      [old],
    )
    await env.admin.query("update social_accounts set name = 'forno.luce' where id = $1", [
      agency.facebook,
    ])
    const draft = await call(agent.client, 'create_post_draft', reel(agency, video))
    expect((draft.body['destinations'] as Body[]).map((d) => d['accountId'])).toEqual([
      agency.instagram,
    ])
    // without «@» the username and the Page's name are both the client's: the id is asked
    const both = await call(agent.client, 'create_post_draft', {
      ...reel(agency, video),
      accounts: ['forno.luce'],
    })
    expect(String(both.body['message'])).toContain('corrisponde a più account')
  })

  test('check_post says what the panel would, without saving anything', async () => {
    const { agency, agent, video } = await world()
    const checks = await call(agent.client, 'check_post', reel(agency, video))
    expect(checks.body).toMatchObject({ canSchedule: true })
    const { rows } = await env.admin.query('select 1 from posts where workspace_id = $1', [
      agency.workspaceId,
    ])
    expect(rows).toHaveLength(0)
  })
})

describe('changes, with the version read', () => {
  test('a draft changes with its version; an old version is a conflict', async () => {
    const { agency, agent, video } = await world()
    const draft = await call(agent.client, 'create_post_draft', reel(agency, video))
    const ref = { clientId: agency.workspaceId, postId: draft.body['postId'] }
    const changed = await call(agent.client, 'update_post_draft', {
      ...ref,
      version: 1,
      caption: 'Il pane di domani',
    })
    expect(changed.body).toMatchObject({ caption: 'Il pane di domani', version: 2 })
    const stale = await call(agent.client, 'update_post_draft', {
      ...ref,
      version: 1,
      caption: 'x',
    })
    expect(stale.body).toMatchObject({ code: 'CONFLICT' })
  })

  test('a text for one platform leaves the others as they were', async () => {
    const { agency, agent, video } = await world()
    const draft = await call(agent.client, 'create_post_draft', {
      ...reel(agency, video),
      captionByPlatform: { instagram: 'Solo per Instagram' },
    })
    const ref = { clientId: agency.workspaceId, postId: draft.body['postId'] }
    const facebook = await call(agent.client, 'update_post_draft', {
      ...ref,
      version: 1,
      captionByPlatform: { facebook: 'Solo per Facebook' },
    })
    expect(facebook.body).toMatchObject({
      caption: 'Il pane di oggi',
      captionByPlatform: { instagram: 'Solo per Instagram', facebook: 'Solo per Facebook' },
    })
    const common = await call(agent.client, 'update_post_draft', {
      ...ref,
      version: 2,
      caption: 'Il pane di domani',
    })
    expect(common.body).toMatchObject({
      caption: 'Il pane di domani',
      captionByPlatform: { instagram: 'Solo per Instagram', facebook: 'Solo per Facebook' },
    })
  })

  test('a scheduled post moves, goes back to draft, or is cancelled; never changed as a draft', async () => {
    const { agency, agent, video } = await world()
    const done = await call(agent.client, 'schedule_post', { newPost: reel(agency, video) })
    const ref = { clientId: agency.workspaceId, postId: done.body['postId'] }
    const asDraft = await call(agent.client, 'update_post_draft', {
      ...ref,
      version: done.body['version'],
      caption: 'x',
    })
    expect(asDraft.body).toMatchObject({ code: 'CONFLICT' })

    const moved = await call(agent.client, 'reschedule_post', {
      ...ref,
      version: done.body['version'],
      localDate: '2027-06-11',
      localTime: '09:30',
    })
    expect(moved.body).toMatchObject({
      status: 'scheduled',
      when: { text: 'venerdì 11 giugno 2027, 09:30, ora di Roma' },
    })
    const back = await call(agent.client, 'unschedule_post', {
      ...ref,
      version: moved.body['version'],
    })
    expect(back.body).toMatchObject({ status: 'draft' })
    const again = await call(agent.client, 'schedule_post', {
      ...ref,
      version: back.body['version'],
    })
    const cancelled = await call(agent.client, 'cancel_post', {
      ...ref,
      version: again.body['version'],
    })
    expect(cancelled.body).toMatchObject({ status: 'cancelled' })
    const gone = await call(agent.client, 'delete_draft', ref)
    expect(gone.body).toEqual({ postId: ref.postId, deleted: true })
  })

  test('duplicate makes drafts on the dates given; notes are the agency’s', async () => {
    const { agency, agent, video } = await world()
    const draft = await call(agent.client, 'create_post_draft', reel(agency, video))
    const ref = { clientId: agency.workspaceId, postId: draft.body['postId'] }
    const copies = await call(agent.client, 'duplicate_post', {
      ...ref,
      dates: [
        { localDate: '2027-06-17', localTime: '18:00' },
        { localDate: '2027-06-24', localTime: '18:00' },
      ],
    })
    expect(copies.body['copies']).toMatchObject([
      { status: 'draft', when: { localDate: '2027-06-17' } },
      { status: 'draft', when: { localDate: '2027-06-24' } },
    ])
    const note = await call(agent.client, 'add_post_note', { ...ref, body: 'Foto da rifare?' })
    expect(note.body).toMatchObject({ body: 'Foto da rifare?' })
    const notes = await call(agent.client, 'list_post_notes', ref)
    expect(notes.body['notes']).toHaveLength(1)
    expect(
      (await call(agent.client, 'list_labels', { clientId: agency.workspaceId })).body,
    ).toEqual({ labels: [] })
    expect(
      (await call(agent.client, 'list_caption_templates', { clientId: agency.workspaceId })).body,
    ).toEqual({ templates: [] })
  })
})

describe('limits and permissions', () => {
  test('the Owner’s daily limit for agents: past it, the post stays a draft', async () => {
    const { agency, agent, video } = await world()
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{agents}',
         coalesce(settings->'agents', '{}'::jsonb) || '{"dailyPostLimit": 1}'::jsonb) where id = $1`,
      [agency.organizationId],
    )
    const first = await call(agent.client, 'schedule_post', { newPost: reel(agency, video) })
    expect(first.body).toMatchObject({ scheduled: true, agentPostsLeftToday: 0 })
    const draft = await call(agent.client, 'create_post_draft', reel(agency, video))
    const second = await call(agent.client, 'schedule_post', {
      clientId: agency.workspaceId,
      postId: draft.body['postId'],
      version: 1,
    })
    expect(second.body).toMatchObject({ code: 'LIMIT_REACHED' })
    expect(String(second.body['message'])).toContain('dal pannello')
    const { rows } = await env.admin.query<{ status: string }>(
      'select status from posts where id = $1',
      [draft.body['postId']],
    )
    expect(rows[0]?.status).toBe('draft')
  })

  test('an agent can do what its person can: an Editor drafts but does not schedule, a Viewer writes nothing', async () => {
    const agency = await agencyWithClient(env)
    const editor = await agentOf(env, agency, { role: 'editor' })
    const video = await readyVideo(env, agency, editor.userId)
    const draft = await call(editor.client, 'create_post_draft', reel(agency, video))
    expect(draft.isError, draft.text).toBe(false)
    const refused = await call(editor.client, 'schedule_post', {
      clientId: agency.workspaceId,
      postId: draft.body['postId'],
      version: 1,
    })
    expect(refused.body).toMatchObject({ code: 'FORBIDDEN' })
    // in one step: refused before a draft is made, so a second try leaves no copies behind
    const postsBefore = await countPosts(agency.workspaceId)
    const inOneStep = await call(editor.client, 'schedule_post', { newPost: reel(agency, video) })
    expect(inOneStep.body).toMatchObject({ code: 'FORBIDDEN' })
    expect(await countPosts(agency.workspaceId)).toBe(postsBefore)

    const viewer = await agentOf(env, agency, { role: 'viewer' })
    const none = await call(viewer.client, 'create_post_draft', reel(agency, video))
    expect(none.isError).toBe(true)
    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(none.body['code'])
  })

  test('publishing at once needs `publish`, given only when the Owner allows it', async () => {
    const agency = await agencyWithClient(env)
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{agents}',
         coalesce(settings->'agents', '{}'::jsonb) || '{"maxScope": "publish"}'::jsonb) where id = $1`,
      [agency.organizationId],
    )
    const agent = await agentOf(env, agency, { scopes: ['read', 'drafts', 'schedule', 'publish'] })
    const video = await readyVideo(env, agency, agent.userId)
    const draft = await call(agent.client, 'create_post_draft', reel(agency, video))
    const out = await call(agent.client, 'publish_now', {
      clientId: agency.workspaceId,
      postId: draft.body['postId'],
      version: 1,
    })
    expect(out.isError, out.text).toBe(false)
    expect(out.body).toMatchObject({ status: 'scheduled', agentVia: 'Claude' })
    const log = await auditOf(String(draft.body['postId']))
    expect(log.at(-1)).toMatchObject({ action: 'post.published_now', source: 'mcp' })

    // another agency's post is not found here either
    const other = await agencyWithClient(env)
    const theirs = await agentOf(env, other)
    const theirVideo = await readyVideo(env, other, theirs.userId)
    const theirDraft = await call(theirs.client, 'create_post_draft', reel(other, theirVideo))
    const ref = { clientId: other.workspaceId, postId: theirDraft.body['postId'] }
    for (const [tool, args] of [
      ['publish_now', { ...ref, version: 1 }],
      ['retry_destination', { ...ref, accountId: other.instagram }],
    ] as const) {
      const answer = await call(agent.client, tool, args)
      expect(answer.body['code'], `${tool}: ${answer.text}`).toBe('NOT_FOUND')
    }
  })
})

describe('another agency’s ids are «not found» (spec §10)', () => {
  test('every tool of the posts', async () => {
    const { agency, agent } = await world()
    const other = await agencyWithClient(env)
    const theirAgent = await agentOf(env, other)
    const otherVideo = await readyVideo(env, other, theirAgent.userId)
    const otherPost = String(
      (await call(theirAgent.client, 'create_post_draft', reel(other, otherVideo))).body['postId'],
    )
    const theirs = { clientId: other.workspaceId, postId: otherPost }
    const probes: [string, Body][] = [
      ['check_post', reel(other, otherVideo)],
      ['create_post_draft', reel(other, otherVideo)],
      ['update_post_draft', { ...theirs, version: 1, caption: 'x' }],
      ['schedule_post', { ...theirs, version: 1 }],
      ['schedule_post', { newPost: reel(other, otherVideo) }],
      ['reschedule_post', { ...theirs, version: 1, ...WHEN }],
      ['unschedule_post', { ...theirs, version: 1 }],
      ['cancel_post', { ...theirs, version: 1 }],
      ['duplicate_post', { ...theirs, dates: [WHEN] }],
      ['delete_draft', theirs],
      ['add_post_note', { ...theirs, body: 'x' }],
      ['list_post_notes', theirs],
      ['list_caption_templates', { clientId: other.workspaceId }],
      ['list_labels', { clientId: other.workspaceId }],
      // our client, their file or post
      ['create_post_draft', reel(agency, otherVideo, { accounts: [agency.instagram] })],
      ['update_post_draft', { ...theirs, clientId: agency.workspaceId, version: 1, caption: 'x' }],
    ]
    for (const [tool, args] of probes) {
      const answer = await call(agent.client, tool, args)
      expect(answer.body['code'], `${tool}: ${answer.text}`).toBe('NOT_FOUND')
    }
  })
})
