import type { AgentScope } from '@app/domain'
import { seed, imageFixture } from '@app/infrastructure/testing'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { VIEW_MIME_TYPE } from './apps/views.js'
import {
  WHEN,
  agencyWithClient,
  agentOf,
  asSystem,
  clientFor,
  readyVideo,
  startToolsEnv,
  type ToolsEnv,
} from '../tests/tools-env.js'

// The prompts and the previews in the chat (plan 10 Tasks M10 and M11) through the official client
// against the real server: the views as resources, their data in the answer's `_meta` (never in
// what the model reads), read with the person's rights; the prompts of the agency's modules.

let env: ToolsEnv
beforeAll(async () => {
  env = await startToolsEnv()
})
afterAll(async () => {
  await env.close()
})

async function world(opts: { views?: boolean; scopes?: AgentScope[] } = {}) {
  const agency = await agencyWithClient(env)
  const agent = await agentOf(env, agency, opts.scopes ? { scopes: opts.scopes } : {})
  const video = await readyVideo(env, agency, agent.userId)
  const client = opts.views
    ? await clientFor(env, agent.accessToken, { views: true })
    : agent.client
  return { agency, agent, video, client }
}

const VIEW = 'feedway/view'

describe('the previews (MCP Apps)', () => {
  test('are resources of their own, an HTML page per view', async () => {
    const { client } = await world({ views: true })
    const { resources } = await client.listResources()
    expect(resources.map((r) => [r.uri, r.mimeType])).toEqual([
      ['ui://feedway/post.html', VIEW_MIME_TYPE],
      ['ui://feedway/calendar.html', VIEW_MIME_TYPE],
      ['ui://feedway/bulk.html', VIEW_MIME_TYPE],
      ['ui://feedway/upload.html', VIEW_MIME_TYPE],
      ['ui://feedway/insights.html', VIEW_MIME_TYPE],
    ])
    const read = await client.readResource({ uri: 'ui://feedway/post.html' })
    const [page] = read.contents
    expect(page?.mimeType).toBe(VIEW_MIME_TYPE)
    expect(page && 'text' in page ? page.text : '').toContain('data-view="post"')
  })

  test('tools/list names the view of each tool that has one', async () => {
    const { client } = await world({ views: true })
    const { tools } = await client.listTools()
    const draft = tools.find((t) => t.name === 'create_post_draft')
    expect(draft?._meta).toMatchObject({
      ui: { resourceUri: 'ui://feedway/post.html' },
      'openai/outputTemplate': 'ui://feedway/post.html',
    })
    expect(tools.find((t) => t.name === 'get_context')?._meta?.['ui']).toBeUndefined()
  })

  test('a draft carries the names, the accounts and what may be done, away from the model', async () => {
    const { agency, video, client } = await world({ views: true })
    const result = await client.callTool({
      name: 'create_post_draft',
      arguments: {
        clientId: agency.workspaceId,
        type: 'reel',
        mediaIds: [video],
        caption: 'Il pane di oggi',
        allAccounts: true,
        ...WHEN,
      },
    })
    expect(result.isError).not.toBe(true)
    const data = (result._meta as Record<string, unknown> | undefined)?.[VIEW] as Record<
      string,
      unknown
    >
    expect(data).toMatchObject({
      client: { id: agency.workspaceId, name: 'Forno Luce' },
      post: {
        type: 'reel',
        status: 'draft',
        when: 'giovedì 10 giugno 2027, 18:00, ora di Roma',
        caption: { common: 'Il pane di oggi' },
        agentVia: 'Claude',
      },
      can: { schedule: true },
    })
    expect((data['post'] as { destinations: unknown[] }).destinations).toEqual(
      expect.arrayContaining([
        { platform: 'instagram', name: '@forno.luce' },
        { platform: 'facebook', name: 'Forno Luce Pagina' },
      ]),
    )
    // the model reads the answer as before: no view in it, no picture for a chat that draws
    expect(JSON.stringify(result.content)).not.toContain('Forno Luce Pagina')
    expect(result.structuredContent).not.toHaveProperty('client')
    expect((result.content as { type: string }[]).every((c) => c.type === 'text')).toBe(true)
  })

  test('the preview offers «Programma» only with the permission to schedule', async () => {
    const { agency, video, client } = await world({ views: true, scopes: ['read', 'drafts'] })
    const result = await client.callTool({
      name: 'create_post_draft',
      arguments: { clientId: agency.workspaceId, type: 'reel', mediaIds: [video], ...WHEN },
    })
    const data = (result._meta as Record<string, unknown>)[VIEW] as Record<string, unknown>
    expect(data['can']).toEqual({ schedule: false })
  })

  test('the month names the client and keeps the post asked for in evidence', async () => {
    const { agency, video, client } = await world({ views: true })
    const draft = await client.callTool({
      name: 'schedule_post',
      arguments: {
        newPost: {
          clientId: agency.workspaceId,
          type: 'reel',
          mediaIds: [video],
          allAccounts: true,
          ...WHEN,
        },
      },
    })
    const postId = String((draft.structuredContent as Record<string, unknown>)['postId'])
    const month = await client.callTool({
      name: 'get_calendar',
      arguments: {
        from: '2027-06-01',
        to: '2027-06-30',
        clientId: agency.workspaceId,
        highlightPostId: postId,
      },
    })
    expect(month.isError).not.toBe(true)
    const view = (month._meta as Record<string, unknown>)[VIEW] as Record<string, unknown>
    expect(view).toMatchObject({
      client: { id: agency.workspaceId, name: 'Forno Luce' },
      highlightPostId: postId,
    })
    expect(String(view['panelUrl'])).toContain(
      `/spazi/${agency.slug}/calendario?vista=mese&da=2027-06-01`,
    )
  })

  test('a failed call has no view: the error stays the answer', async () => {
    const { client } = await world({ views: true })
    const result = await client.callTool({
      name: 'get_post',
      arguments: {
        clientId: '00000000-0000-4000-8000-000000000000',
        postId: '00000000-0000-4000-8000-000000000001',
      },
    })
    expect(result.isError).toBe(true)
    expect(result._meta?.[VIEW]).toBeUndefined()
  })
})

/** A photo of the client with its thumbnail in the library's storage. */
async function photo(agency: Awaited<ReturnType<typeof agencyWithClient>>, uploadedBy: string) {
  const bytes = await imageFixture('photo.png')
  const key = `org/${agency.organizationId}/media/view-${agency.workspaceId}/thumbnail.jpg`
  await env.services.storage.put(key, bytes, { contentType: 'image/jpeg' })
  return seed(env.tdb.runtimeUrl, (s) =>
    s.media(agency.organizationId, agency.workspaceId, {
      uploadedBy,
      kind: 'image',
      variants: [
        { purpose: 'thumbnail', storageKey: key, mime: 'image/jpeg', sizeBytes: bytes.length },
      ],
    }),
  )
}

describe('the thumbnails of a post', () => {
  test('go in the view for a chat that draws it, to the model for one that does not', async () => {
    const agency = await agencyWithClient(env)
    const agent = await agentOf(env, agency)
    const mediaId = await photo(agency, agent.userId)
    const args = { clientId: agency.workspaceId, type: 'photo', mediaIds: [mediaId] }

    const drawn = await (
      await clientFor(env, agent.accessToken, { views: true })
    ).callTool({ name: 'create_post_draft', arguments: args })
    const view = (drawn._meta as Record<string, unknown>)[VIEW] as {
      post: { media: { id: string; thumbnail: string | null }[] }
    }
    expect(view.post.media.map((m) => m.id)).toEqual([mediaId])
    expect(view.post.media[0]?.thumbnail).toMatch(/^data:image\/jpeg;base64,/)
    expect((drawn.content as { type: string }[]).map((c) => c.type)).toEqual(['text'])

    const plain = await agent.client.callTool({ name: 'create_post_draft', arguments: args })
    expect((plain.content as { type: string }[]).map((c) => c.type)).toEqual(['text', 'image'])
  })
})

describe('the prompts', () => {
  test('are listed for the agency, and one fills in the client', async () => {
    const { client } = await world()
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name).sort()).toEqual([
      'import_editorial_plan',
      'plan_client_month',
      'prepare_week_posts',
      'today',
    ])
    const prompt = await client.getPrompt({
      name: 'plan_client_month',
      arguments: { client: 'Forno Luce', month: 'dicembre 2026' },
    })
    const [message] = prompt.messages
    expect(message?.role).toBe('user')
    expect(message?.content).toMatchObject({ type: 'text' })
    expect(message && 'text' in message.content ? message.content.text : '').toContain(
      'il mese di dicembre 2026 per il cliente «Forno Luce»',
    )
  })

  test('a prompt whose module is off for the agency is not offered', async () => {
    const { agency, client } = await world()
    // the plan is a module: with it off, its prompts go with its tools
    await asSystem(
      env,
      `update organizations set settings = jsonb_set(settings, '{modules,plan}', 'false') where id = $1`,
      [agency.organizationId],
    )
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).not.toContain('import_editorial_plan')
  })
})
