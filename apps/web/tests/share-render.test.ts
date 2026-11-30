import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import type { ClientView, ClientViewPost } from '@app/application'
import { FEEDWAY_MARK_SVG } from '../server/public-host/share/feedway-mark.js'
import {
  SHARE_PAGE_CSP,
  renderClientCalendar,
  renderClientPost,
  renderGone,
  renderPasswordForm,
} from '../server/public-host/share/render.js'

// The client's page as HTML (plan 10 Task 5, P1): only the fields of the view, every text
// escaped, links only to https, the one style and the one script allowed by their hash.

const paths = { base: '/share/AbCdEfGhIjKlMnOpQrStUvWxYz012345' }

const post = (over: Partial<ClientViewPost> = {}): ClientViewPost => ({
  id: '0193a1b2-0000-7000-8000-000000000001',
  localDate: '2026-12-03',
  localTime: '12:30',
  type: 'reel',
  platforms: ['instagram', 'facebook'],
  state: 'scheduled',
  caption: 'Il pane del mattino',
  files: [{ mediaId: '0193a1b2-0000-7000-8000-0000000000f1', kind: 'video', playable: true }],
  links: [],
  ...over,
})

const view = (posts: ClientViewPost[] = [post()]): ClientView => ({
  clientName: 'Forno Luce',
  agencyName: 'Studio Riva',
  logos: { agency: true, client: false },
  timeZone: 'Europe/Rome',
  today: '2026-12-01',
  months: [
    {
      month: '2026-12',
      from: '2026-12-01',
      to: '2026-12-31',
      posts,
      plan: [
        {
          id: '0193a1b2-0000-7000-8000-0000000000a1',
          localDate: '2026-12-05',
          localTime: null,
          type: 'carousel',
          title: 'Natale <in forno>',
        },
      ],
    },
  ],
})

const hashOf = (page: string, tag: 'style' | 'script') => {
  const body = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page)?.[1] ?? ''
  return `'sha256-${createHash('sha256').update(body).digest('base64')}'`
}

describe('the calendar page', () => {
  test('has the posts, the plan «In preparazione», the logos it has, nothing else', () => {
    const page = renderClientCalendar(view(), paths)
    expect(page).toContain('<h1>Forno Luce</h1>')
    expect(page).toContain(`${paths.base}/post/${post().id}`)
    expect(page).toContain(`${paths.base}/f/${post().files[0]?.mediaId ?? ''}.jpg`)
    expect(page).toContain(`${paths.base}/logo/agenzia.webp`)
    expect(page).toContain('Gestito da')
    expect(page).toContain('/share/_/feedway.svg')
    expect(page).not.toContain('/logo/cliente.webp')
    expect(page).toContain('In preparazione')
    expect(page).toContain('Natale &lt;in forno&gt;')
    expect(page).toContain('Giovedì 3 dicembre')
    expect(page).toContain('Dicembre 2026')
  })

  test('escapes every text of the view', () => {
    const evil = '<script>alert(1)</script>"\''
    const page = renderClientCalendar(
      { ...view([post({ caption: evil })]), clientName: evil, agencyName: evil },
      paths,
    )
    expect(page).not.toContain('<script>alert')
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;')
  })

  test('without posts says so', () => {
    const base = view()
    const empty = { ...base, months: base.months.map((m) => ({ ...m, posts: [], plan: [] })) }
    expect(renderClientCalendar(empty, paths)).toContain('Per ora non ci sono contenuti')
  })

  test('the style and the script are the ones the policy allows, and no other', () => {
    for (const page of [
      renderClientCalendar(view(), paths),
      renderClientPost(view(), post(), paths),
      renderPasswordForm(paths, 'wrong'),
      renderGone(),
    ]) {
      expect(SHARE_PAGE_CSP).toContain(`style-src ${hashOf(page, 'style')}`)
      expect(SHARE_PAGE_CSP).toContain(`script-src ${hashOf(page, 'script')}`)
      expect(page.match(/<style>/g)).toHaveLength(1)
      expect(page.match(/<script>/g)).toHaveLength(1)
      // inline attributes would need 'unsafe-hashes'
      expect(page).not.toMatch(/\sstyle="|\son[a-z]+="/)
    }
  })
})

describe('the page of a post', () => {
  test('a video plays its preview, with its thumbnail as the poster', () => {
    const page = renderClientPost(view(), post(), paths)
    const id = post().files[0]?.mediaId ?? ''
    expect(page).toContain(`poster="${paths.base}/f/${id}.jpg"`)
    expect(page).toContain(`src="${paths.base}/f/${id}.mp4"`)
    expect(page).toContain('Il pane del mattino')
  })

  test('links only to https addresses', () => {
    const page = renderClientPost(
      view(),
      post({
        state: 'published',
        links: [
          { platform: 'instagram', url: 'https://www.instagram.com/p/abc/' },
          { platform: 'facebook', url: 'javascript:alert(1)' },
        ],
      }),
      paths,
    )
    expect(page).toContain('href="https://www.instagram.com/p/abc/"')
    expect(page).toContain('rel="noopener noreferrer"')
    expect(page).not.toContain('javascript:')
  })

  test('no caption when the link does not show it', () => {
    expect(renderClientPost(view(), post({ caption: null }), paths)).not.toContain(
      'Il pane del mattino',
    )
  })
})

test('the password form posts to its own link only', () => {
  const page = renderPasswordForm(paths, null)
  expect(page).toContain(`<form class="panel" method="post" action="${paths.base}">`)
  expect(page).not.toContain('role="alert"')
  expect(renderPasswordForm(paths, 'limited')).toContain('Troppi tentativi')
})

test('the mark of the footer is the one of the brand files', () => {
  const file = readFileSync(
    new URL('../public/brand/feedway-horizontal-carbone.svg', import.meta.url),
    'utf8',
  )
  expect(FEEDWAY_MARK_SVG).toBe(file.trim())
})
