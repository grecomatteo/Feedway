import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import type { ClientView, ClientViewPost } from '@app/application'
import { clientViewToday, summarizeAccount } from '@app/domain'
import type { LinkInsights } from '@app/application'
import { FEEDWAY_MARK_SVG } from '../server/public-host/share/feedway-mark.js'
import * as render from '../server/public-host/share/render.js'

const renderClientCalendar = (...a: Parameters<typeof render.renderClientCalendar>) =>
  render.renderClientCalendar(...a).html
const renderClientPost = (...a: Parameters<typeof render.renderClientPost>) =>
  render.renderClientPost(...a).html
const renderPasswordForm = (...a: Parameters<typeof render.renderPasswordForm>) =>
  render.renderPasswordForm(...a).html

// The client's page as HTML (plan 10 Task 5, P1): only the fields of the view, every text
// escaped, links only to https, the one style and the one script allowed by their hash.

const paths = { base: '/share/AbCdEfGhIjKlMnOpQrStUvWxYz012345' }

const post = (over: Partial<ClientViewPost> = {}): ClientViewPost => ({
  id: '0193a1b2-0000-7000-8000-000000000001',
  localDate: '2026-12-03',
  localTime: '12:30',
  type: 'reel',
  platforms: ['instagram', 'facebook'],
  accounts: [
    { platform: 'instagram', name: '@forno.luce' },
    { platform: 'facebook', name: 'Forno <Luce>' },
  ],
  state: 'scheduled',
  caption: 'Il pane del mattino',
  files: [{ mediaId: '0193a1b2-0000-7000-8000-0000000000f1', kind: 'video', playable: true }],
  cover: null,
  links: [],
  ...over,
})

const view = (posts: ClientViewPost[] = [post()]): ClientView => ({
  clientName: 'Forno Luce',
  agencyName: 'Studio Riva',
  logos: { agency: true, client: false },
  brand: { background: '#1f5aa6', text: '#ffffff' },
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
  insights: null,
})

/** The hash of a text the page is built from, never of the page itself. */
const hashOf = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const BRAND_CSS = ':root{--agency:#1f5aa6;--on-agency:#ffffff}'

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

  test('a row on the phone says where it goes and its state, «Programmato» too (prova 0.16.0)', () => {
    const page = renderClientCalendar(view(), paths)
    const row = page.slice(page.indexOf('<li class="item">'))
    expect(row).toMatch(
      /<span>@forno\.luce · Forno &lt;Luce&gt;<\/span><span class="state scheduled">Programmato<\/span>/,
    )
    // a post read before the accounts were there: the platforms, as before
    const old = renderClientCalendar(view([post({ accounts: [] })]), paths)
    expect(old).toContain('<span>Instagram · Facebook</span>')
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

  test('the title stands 32 px under the bar, on a phone too (pre-1.0 review, 19)', () => {
    expect(render.SHARE_CSS).toContain('main.wrap{padding-top:32px;padding-bottom:48px}')
    expect(render.SHARE_CSS).not.toMatch(/main\.wrap\{padding-top:(?!32px)/)
  })

  test('a card never spills out of its day on a computer (controllo B, 29/12)', () => {
    // the column of a day's cards shrinks to the day: the long titles end with «…»
    expect(render.SHARE_CSS).toMatch(/\.cards\{[^}]*grid-template-columns:minmax\(0,1fr\)/)
    // a content of the plan has two lines for its title, the only thing it says
    expect(render.SHARE_CSS).toMatch(/\.card\.plan \.w\{[^}]*-webkit-line-clamp:2/)
    // the grid from 1024 px, as the panel's month: on a tablet seven columns of 108 px cut
    // «Pubblicato», the list of days reads
    expect(render.SHARE_CSS).toContain(
      '@media (min-width:1024px){.grid{display:block}.days{display:none}}',
    )
  })

  test('without posts says so', () => {
    const base = view()
    const empty = { ...base, months: base.months.map((m) => ({ ...m, posts: [], plan: [] })) }
    expect(renderClientCalendar(empty, paths)).toContain('Per ora non ci sono contenuti')
  })

  test('the styles and the script are the ones the policy allows, and no other', () => {
    for (const [{ html, csp }, styles] of [
      [render.renderClientCalendar(view(), paths), [render.SHARE_CSS, BRAND_CSS]],
      [render.renderClientPost(view(), post(), paths), [render.SHARE_CSS, BRAND_CSS]],
      [render.renderPasswordForm(paths, 'wrong'), [render.SHARE_CSS]],
      [render.renderGone(), [render.SHARE_CSS]],
    ] as const) {
      expect([...html.matchAll(/<style>([\s\S]*?)<\/style[^>]*>/gi)].map((m) => m[1])).toEqual(
        styles,
      )
      expect(csp).toContain(`style-src ${styles.map(hashOf).join(' ')};`)
      expect(
        [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script[^>]*>/gi)].map((m) => m[1]),
      ).toEqual([render.PRINT_SCRIPT])
      expect(csp).toContain(`script-src ${hashOf(render.PRINT_SCRIPT)};`)
      expect(csp).not.toContain('unsafe')
      // inline attributes would need 'unsafe-hashes'
      expect(html).not.toMatch(/\sstyle="|\son[a-z]+="/i)
    }
  })

  test('the agency’s colour paints the strip and today; a colour that is not one is left out', () => {
    const page = render.renderClientCalendar(view(), paths)
    expect(page.html).toContain(`<style>${BRAND_CSS}</style>`)
    const odd = render.renderClientCalendar(
      { ...view(), brand: { background: 'red;}body{display:none', text: '#ffffff' } },
      paths,
    )
    expect(odd.html).not.toContain('--agency:red')
    expect(odd.html.match(/<style\b/gi)).toHaveLength(1)
    // the pages before the link opens keep Feedway's orange
    expect(render.renderGone().html.match(/<style\b/gi)).toHaveLength(1)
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

describe('the preview of the link in a chat (2.2.8)', () => {
  const withOrigin = { ...paths, origin: 'https://pub.example.it' }
  const head = (html: string) => html.slice(0, html.indexOf('</head>'))
  const meta = (html: string, property: string) =>
    new RegExp(`<meta property="${property}" content="([^"]*)">`).exec(head(html))?.[1] ?? null

  test('the calendar: the client, the agency and its logo, by whole address', () => {
    const page = renderClientCalendar(view(), withOrigin)
    expect(meta(page, 'og:title')).toBe('Calendario di Forno Luce')
    expect(meta(page, 'og:description')).toContain('Studio Riva')
    expect(meta(page, 'og:url')).toBe(`https://pub.example.it${paths.base}`)
    expect(meta(page, 'og:image')).toBe(`https://pub.example.it${paths.base}/logo/agenzia.webp`)
    expect(head(page)).toContain('<meta name="robots" content="noindex, nofollow">')
  })

  test('a post shows the calendar’s preview: no caption, no picture, no type', () => {
    const page = renderClientPost(view(), post(), withOrigin)
    expect(meta(page, 'og:title')).toBe('Calendario di Forno Luce')
    expect(head(page)).not.toContain('Il pane del mattino')
    expect(head(page)).not.toContain('/f/')
  })

  test('no logo, no picture; names escaped', () => {
    const page = renderClientCalendar(
      { ...view(), clientName: 'Forno "Luce" <&>', logos: { agency: false, client: true } },
      withOrigin,
    )
    expect(meta(page, 'og:image')).toBeNull()
    expect(meta(page, 'og:title')).toBe('Calendario di Forno &quot;Luce&quot; &lt;&amp;&gt;')
  })

  test('behind a password, nothing of the client', () => {
    const page = renderPasswordForm(withOrigin, null)
    expect(meta(page, 'og:title')).toBe('Calendario protetto')
    expect(meta(page, 'og:image')).toBeNull()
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

// «Stampa o salva PDF» (plan 10 Task 7): A4 landscape, one month a page, the logos on every
// page, only from today on (§11.10), small pictures with time and type, never a button.

const sheetsOf = (html: string) => html.slice(html.indexOf('<div class="sheets'))
const sources: render.PrintSources = {
  mark: '/brand/feedway-horizontal-carbone.svg',
  thumb: (id) => `/api/v1/orgs/riva/workspaces/w1/media/${id}/file/thumbnail`,
  agencyLogo: '/api/v1/orgs/riva/logo/256',
  clientLogo: null,
}

describe('the print of the link', () => {
  const twoMonths = (): ClientView => {
    const base = view([
      post({ id: 'p-past', localDate: '2026-12-03', localTime: '09:15' }),
      post({ id: 'p-next', localDate: '2026-12-20', localTime: '18:45' }),
    ])
    return {
      ...base,
      today: '2026-12-10',
      months: [
        ...base.months,
        {
          month: '2027-01',
          from: '2027-01-01',
          to: '2027-01-31',
          posts: [post({ id: 'p-jan', localDate: '2027-01-07', localTime: '11:00' })],
          plan: [],
        },
      ],
    }
  }

  test('one A4 landscape page a month, each with the logos and the month', () => {
    const sheets = sheetsOf(renderClientCalendar(twoMonths(), paths))
    expect(sheets.match(/<section class="sheet/g)).toHaveLength(2)
    expect(sheets).toContain('Dicembre 2026')
    expect(sheets).toContain('Gennaio 2027')
    expect(sheets.match(/logo\/agenzia\.webp/g)).toHaveLength(2)
    expect(render.SHARE_CSS).toContain('@page{size:A4 landscape')
    expect(render.SHARE_CSS).toMatch(/\.sheet\{[^}]*break-after:page/)
  })

  test('only from today on: a post of an earlier day of the month is not printed', () => {
    const sheets = sheetsOf(renderClientCalendar(twoMonths(), paths))
    expect(sheets).toContain('18:45')
    expect(sheets).toContain('11:00')
    expect(sheets).not.toContain('09:15')
    // a day before today is an empty cell, today has the agency's mark
    expect(sheets).toContain(
      '<td class="out"><div class="cell"><span class="num">3</span></div></td>',
    )
    expect(sheets).toContain('<td class="today"><div class="cell"><span class="num">10</span>')
  })

  test('«da oggi» at midnight in Rome: 22:59Z prints the day, 23:00Z starts from the next', () => {
    // December only, one post on the 10th late in the evening: only the agency's day decides
    const at = (iso: string) =>
      sheetsOf(
        renderClientCalendar(
          {
            ...twoMonths(),
            today: clientViewToday(new Date(iso), 'Europe/Rome'),
            months: twoMonths()
              .months.slice(0, 1)
              .map((m) => ({
                ...m,
                posts: [post({ id: 'p-ten', localDate: '2026-12-10', localTime: '23:30' })],
              })),
          },
          paths,
        ),
      )
    const evening = at('2026-12-10T22:59:00Z')
    expect(evening).toContain('23:30')
    expect(evening).toContain('<td class="today"><div class="cell"><span class="num">10</span>')
    const midnight = at('2026-12-10T23:00:00Z')
    expect(midnight).not.toContain('23:30')
    expect(midnight).toContain(
      '<td class="out"><div class="cell"><span class="num">10</span></div></td>',
    )
    expect(midnight).toContain('<td class="today"><div class="cell"><span class="num">11</span>')
  })

  test('no button, no link to open: paper only', () => {
    const sheets = sheetsOf(renderClientCalendar(twoMonths(), paths))
    expect(sheets).not.toContain('<a ')
    expect(sheets).not.toContain('<button')
  })

  test('the plan in preparation stays dashed, its title escaped', () => {
    const sheets = sheetsOf(renderClientCalendar(view(), paths))
    expect(sheets).toContain('class="pcard prep"')
    expect(sheets).toContain('Natale &lt;in forno&gt;')
  })

  test('a reel shows the photo chosen as its cover', () => {
    const cover = '0193a1b2-0000-7000-8000-0000000000c1'
    const page = renderClientCalendar(view([post({ cover })]), paths)
    expect(sheetsOf(page)).toContain(`${paths.base}/f/${cover}.jpg`)
    // the calendar on the screen too, and the poster of the video on its page
    expect(page.slice(0, page.indexOf('<div class="sheets'))).toContain(`/f/${cover}.jpg`)
    expect(renderClientPost(view(), post({ cover }), paths)).toContain(
      `poster="${paths.base}/f/${cover}.jpg"`,
    )
  })

  test('a day with more than fits says how many more', () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      post({ id: `p${String(i)}`, localDate: '2026-12-21', localTime: `1${String(i)}:00` }),
    )
    const sheets = sheetsOf(renderClientCalendar({ ...view(many), today: '2026-12-01' }, paths))
    // December 2026 has 5 weeks: 2 cards and «e altri 3» fit in a day (controllo B, 29/12)
    expect(sheets).toContain('e altri 3')
    expect(sheets.match(/class="pcard scheduled"/g)).toHaveLength(2)
  })

  test('six weeks: two cards, or one and «e altri N» when there are more', () => {
    // May 2027 starts on a Saturday: six weeks
    const day = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        post({
          id: `m${String(n)}${String(i)}`,
          localDate: '2027-05-11',
          localTime: `1${String(i)}:00`,
        }),
      )
    const may = (posts: ClientViewPost[]) =>
      sheetsOf(
        renderClientCalendar(
          {
            ...view(),
            today: '2027-05-01',
            months: [{ month: '2027-05', from: '2027-05-01', to: '2027-05-31', posts, plan: [] }],
          },
          paths,
        ),
      )
    expect(may(day(2)).match(/class="pcard scheduled"/g)).toHaveLength(2)
    const three = may(day(3))
    expect(three.match(/class="pcard scheduled"/g)).toHaveLength(1)
    expect(three).toContain('e altri 2')
  })

  test('a day keeps the order of the hours, posts and plan together (controllo B, 29/12)', () => {
    const base = view([
      post({ id: 'p-noon', localDate: '2026-12-05', localTime: '12:00' }),
      post({ id: 'p-six', localDate: '2026-12-05', localTime: '18:00' }),
    ])
    const [month] = base.months
    const [natale] = month?.plan ?? []
    if (!month || !natale) throw new Error('the view has its month')
    const page = renderClientCalendar(
      {
        ...base,
        months: [
          {
            ...month,
            plan: [
              { ...natale, localTime: null, title: 'Senza ora' },
              { ...natale, id: 'pl-2', localTime: '15:00', title: 'Alle tre' },
            ],
          },
        ],
      },
      paths,
    )
    const order = (html: string) =>
      ['12:00', 'Alle tre', '18:00', 'Senza ora'].map((t) => html.indexOf(t))
    const ascending = (xs: number[]) =>
      xs.every((x, i) => x > -1 && (i === 0 || x > (xs[i - 1] ?? Infinity)))
    const screen = page.slice(0, page.indexOf('<div class="sheets'))
    // the grid of the computer, then the list of the phone, then the paper
    const grid = screen.slice(screen.indexOf('<div class="grid'), screen.indexOf('<ol class="days'))
    expect(ascending(order(grid))).toBe(true)
    expect(ascending(order(screen.slice(screen.indexOf('<ol class="days'))))).toBe(true)
    // the paper has room for two of them in a day of five weeks: the first two hours
    const paper = sheetsOf(page)
    expect(ascending(order(paper).slice(0, 2))).toBe(true)
    expect(paper).toContain('e altri 2')
  })
})

describe('the print from the panel', () => {
  test('the client’s view with the panel’s pictures, shown on the screen as sheets', () => {
    const { html, csp } = render.renderClientPrint(view(), sources)
    expect(html).toContain('<div class="sheets paper">')
    expect(html).toContain('/api/v1/orgs/riva/workspaces/w1/media/')
    expect(html).toContain('/api/v1/orgs/riva/logo/256')
    expect(html).toContain('/brand/feedway-horizontal-carbone.svg')
    expect(html).not.toContain('/share/')
    expect(html).toContain('Stampa o salva PDF')
    expect(csp).toContain("img-src 'self'")
    expect(html).not.toMatch(/\sstyle="|\son[a-z]+="/i)
  })

  test('the plan: full cards with type, title and time, never a state', () => {
    const plan = view([])
    const { html } = render.renderPlanPrint(plan, sources)
    expect(html).toContain('class="pcard full"')
    expect(html).toContain('Natale &lt;in forno&gt;')
    expect(html).not.toContain('In preparazione')
    expect(html).not.toContain('In ritardo')
    expect(html).toContain('Piano editoriale')
  })

  test('the plan prints its months whole, days before today too', () => {
    const plan: ClientView = { ...view([]), today: '2026-12-20' }
    expect(render.renderPlanPrint(plan, sources).html).toContain('Natale &lt;in forno&gt;')
  })
})

// The statistics in the link (plan 12b, scelta 2): only what the view brings, escaped, the
// charts as SVG without style attributes, their CSS allowed by its hash.
describe('the statistics in the link', () => {
  const span = { from: '2026-11-03', to: '2026-11-30' }
  const previousSpan = { from: '2026-10-06', to: '2026-11-02' }
  const summary = summarizeAccount({
    platform: 'instagram',
    span,
    previousSpan,
    days: [
      { day: '2026-10-20', followers: 90, metrics: { views: 10, total_interactions: 1 } },
      {
        day: '2026-11-10',
        followers: 100,
        metrics: { views: 30, total_interactions: 3, likes: 2 },
      },
      { day: '2026-11-20', followers: 104, metrics: { views: 20, total_interactions: 2 } },
    ],
    firstDay: '2026-10-20',
    totals: { reach: 40 },
    previousTotals: { reach: 50 },
    posts: [],
    previousPosts: [],
  })
  const insights = (over: Partial<LinkInsights> = {}): LinkInsights => ({
    kind: 'last_28',
    timeZone: 'Europe/Rome',
    period: span,
    previous: previousSpan,
    sections: ['numbers', 'followers', 'views', 'best'],
    accounts: [
      {
        id: '0193a1b2-0000-7000-8000-0000000000c1',
        platform: 'instagram',
        name: 'Forno <script>',
        username: null,
        ready: true,
        summary,
      },
    ],
    topPosts: [
      {
        id: '0193a1b2-0000-7000-8000-0000000000d1',
        accountId: '0193a1b2-0000-7000-8000-0000000000c1',
        platform: 'instagram',
        kind: 'reel',
        publishedAt: '2026-11-10T09:00:00.000Z',
        permalink: 'https://www.instagram.com/reel/abc/',
        thumbnail: true,
        interactions: 42,
        views: 900,
      },
    ],
    platformDays: false,
    ...over,
  })

  test('off: no section, no statistics CSS', () => {
    const page = render.renderClientCalendar(view(), paths)
    expect(page.html).not.toContain('Statistiche')
    expect(page.html).not.toContain('--chart-1')
  })

  test('on: numbers, charts and best posts, escaped, the thumbnail under the link', () => {
    const page = render.renderClientCalendar({ ...view(), insights: insights() }, paths)
    const start = page.html.indexOf('<section class="stats"')
    const section = page.html.slice(start, page.html.indexOf('</section>', start))
    expect(section).toContain('<h2 id="stats-h">Statistiche</h2>')
    expect(section).toContain('Ultimi 28 giorni')
    expect(section).toContain('Visualizzazioni')
    // the Instagram app adds the views on Facebook (point 16 of the 0.20.0 test)
    expect(section).toContain('sono solo quelle su Instagram')
    expect(section).toContain('Forno &lt;script&gt;')
    expect(section).not.toContain('<script>')
    expect(section).toContain('class="fw-chart"')
    expect(section).toContain(`${paths.base}/insights/0193a1b2-0000-7000-8000-0000000000d1.webp`)
    expect(section).toContain('href="https://www.instagram.com/reel/abc/"')
    expect(section).not.toMatch(/ style="/)
    // a fall is grey, never red
    expect(section).toMatch(/<span class="d">↘ −20%<\/span>/)
    const styles = [...page.html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? '')
    for (const css of styles) expect(page.csp).toContain(hashOf(css))
  })

  // review of the 0.19.0, 2.1.1 and 2.2.6
  test('a partial period says from when; a small number before is shown, not a percentage', () => {
    const partial = summarizeAccount({
      platform: 'instagram',
      span,
      previousSpan,
      days: [{ day: '2026-11-20', followers: 104, metrics: { views: 20 } }],
      firstDay: '2026-11-20',
      totals: { reach: 2085 },
      previousTotals: { reach: 5 },
      posts: [],
      previousPosts: [],
    })
    const page = render.renderClientCalendar(
      {
        ...view(),
        insights: insights({
          accounts: insights().accounts.map((a) => ({ ...a, summary: partial })),
        }),
      },
      paths,
    ).html
    expect(page).toContain('Parziale: dati dal 20 nov')
    expect(page).toContain('<span class="d">prima: 5</span>')
    expect(page).not.toContain('41.600%')
  })

  test('only the sections chosen; a profile not read says so', () => {
    const page = render.renderClientCalendar(
      {
        ...view(),
        insights: insights({
          sections: ['numbers'],
          accounts: insights().accounts.map((a) => ({ ...a, ready: false })),
        }),
      },
      paths,
    ).html
    expect(page).toContain('non sono ancora disponibili')
    expect(page).not.toContain('class="fw-chart"')
    expect(page).not.toContain('I post migliori')
  })

  test('the month before: its name, and the way back to the 28 days', () => {
    const page = render.renderClientCalendar(
      {
        ...view(),
        insights: insights({
          kind: 'last_month',
          period: { from: '2026-11-01', to: '2026-11-30' },
          previous: { from: '2026-10-02', to: '2026-10-31' },
        }),
      },
      paths,
    ).html
    expect(page).toContain('Novembre 2026')
    expect(page).toContain('confronto con il mese prima')
    expect(page).toContain(`<a href="${paths.base}">Ultimi 28 giorni</a>`)
    const days = render.renderClientCalendar({ ...view(), insights: insights() }, paths).html
    expect(days).toContain(`<a href="${paths.base}?statistiche=mese">Il mese scorso</a>`)
  })
})
