import { MCP_APP_VIEWS, MODULES, mcpToolsOf } from '@app/application'
import { describe, expect, test } from 'vitest'
import { withView } from '../tools.js'
import { drawsViews, UI_EXTENSION, VIEW_DATA_KEY, viewHtml, viewMetaOf, viewUri } from './views.js'

// The previews in the chat (plan 10 Task M11): one page, nothing from outside, a resource per
// view; the drawing itself is tested in the browser (apps/web/tests/e2e/mcp-views.spec.ts).

describe('the page of the views', () => {
  test.each(MCP_APP_VIEWS)('%s loads nothing from outside and knows its view', (view) => {
    const html = viewHtml(view)
    expect(html).toContain(`data-view="${view}"`)
    expect(html).not.toMatch(/<script[^>]+src=/i)
    expect(html).not.toMatch(/<link[^>]+href=/i)
    expect(html).not.toMatch(/@import|url\(/i)
    expect(html).not.toMatch(/\.innerHTML|insertAdjacentHTML|document\.write|eval\(/)
  })
})

describe('the tools with a view', () => {
  const tools = mcpToolsOf(MODULES)
  test('are the post, the calendar, the bulk preview, the upload link and the statistics', () => {
    const withViews = Object.fromEntries(
      tools.flatMap((t) => (t.view ? [[t.name, t.view.app]] : [])),
    )
    expect(withViews).toEqual({
      create_post_draft: 'post',
      update_post_draft: 'post',
      schedule_post: 'post',
      reschedule_post: 'post',
      get_post: 'post',
      get_calendar: 'calendar',
      preview_bulk_schedule: 'bulk',
      create_upload_link: 'upload',
      get_insights: 'insights',
    })
  })

  test('name their resource for MCP Apps and for ChatGPT', () => {
    const tool = tools.find((t) => t.name === 'get_calendar')
    if (!tool) throw new Error('no get_calendar')
    expect(viewMetaOf(tool)).toEqual({
      ui: { resourceUri: viewUri('calendar') },
      'openai/outputTemplate': 'ui://feedway/calendar.html',
      'openai/widgetAccessible': true,
    })
    const plain = tools.find((t) => t.name === 'get_context')
    if (!plain) throw new Error('no get_context')
    expect(viewMetaOf(plain)).toEqual({})
  })
})

describe('an answer with its view', () => {
  const thumb = 'data:image/webp;base64,AAAA'
  const result = { content: [{ type: 'text' as const, text: '{}' }], structuredContent: {} }
  const data = { post: { media: [1, 2, 3, 4].map(() => ({ thumbnail: thumb })) } }

  test('carries the data in _meta, away from the model', () => {
    const out = withView(result, data, true)
    expect(out._meta).toEqual({ [VIEW_DATA_KEY]: data })
    expect(out.content).toEqual(result.content)
  })

  test('gives a chat without views three thumbnails instead', () => {
    const out = withView(result, data, false)
    expect(out.content.filter((c) => c.type === 'image')).toEqual(
      [1, 2, 3].map(() => ({ type: 'image', mimeType: 'image/webp', data: 'AAAA' })),
    )
  })

  test('without data is the answer as it was', () => {
    expect(withView(result, null, false)).toBe(result)
  })

  test('a client draws views when it declares the extension', () => {
    expect(drawsViews({ extensions: { [UI_EXTENSION]: {} } })).toBe(true)
    expect(drawsViews({ extensions: {} })).toBe(false)
    expect(drawsViews(undefined)).toBe(false)
  })
})
