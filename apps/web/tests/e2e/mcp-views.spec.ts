import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { settled } from './support/settled.ts'

// The previews of Feedway inside a chat (plan 10 Task M11): the page `apps/mcp` serves as a
// `ui://` resource, hosted here by a page that plays the chat of MCP Apps (handshake, the tool's
// answer, the calls back). It needs no server: the data are the tools' answers, made up.

const VIEWS = readFileSync(new URL('../../../mcp/src/apps/views.html', import.meta.url), 'utf8')
const THUMB = `data:image/jpeg;base64,${readFileSync(new URL('./fixtures/frame.jpg', import.meta.url)).toString('base64')}`
const PANEL = 'https://pannello.feedway.test/agenzia'

// a sandboxed frame made from a script makes some Chromium builds close the page (seen in the
// cloud containers); the site isolation trials are not what these tests are about
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH
test.use({
  launchOptions: {
    ...(executablePath && { executablePath }),
    args: ['--disable-site-isolation-trials'],
  },
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const shots = process.env.E2E_SCREENSHOTS
const shot = (page: Page, name: string) =>
  shots
    ? page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png`, fullPage: true })
    : Promise.resolve()

/** A value written into the host's script: `<` escaped, so a `</script>` in it ends nothing. */
const script = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

interface HostLog {
  calls: { name: string; arguments: Record<string, unknown> }[]
  links: string[]
  messages: { content: { text: string }[] }[]
  context: { content: { text: string }[]; structuredContent?: Record<string, unknown> }[]
}

/**
 * A chat that hosts one view: it answers the handshake with its theme, sends the tool's result,
 * records every call, link and message, and answers the calls with `answers` by tool.
 */
async function host(
  page: Page,
  view: string,
  result: Record<string, unknown>,
  answers: Record<string, unknown> = {},
) {
  const dark = test.info().project.name.includes('dark')
  const html = VIEWS.replace('__VIEW__', view)
  await page.setContent(`<!doctype html><html lang="it"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Chat</title>
    <style>body{margin:0;padding:16px;background:${dark ? '#262624' : '#f3f3f1'}}
    iframe{width:100%;border:0;display:block;height:300px}</style></head>
    <body><main><h1 style="font:600 14px system-ui;color:${dark ? '#eee' : '#333'}">Chat di prova</h1>
    <iframe title="Anteprima di Feedway" sandbox="allow-scripts"></iframe></main>
    <script>
      const frame = document.querySelector('iframe')
      const RESULT = ${script(result)}
      const ANSWERS = ${script(answers)}
      window.log = { calls: [], links: [], messages: [], context: [] }
      const reply = (id, result) => frame.contentWindow.postMessage({ jsonrpc: '2.0', id, result }, '*')
      window.addEventListener('message', (e) => {
        if (e.source !== frame.contentWindow) return
        const m = e.data
        if (m.method === 'ui/initialize')
          reply(m.id, { protocolVersion: '2026-01-26', hostInfo: { name: 'prova', version: '1' },
            hostCapabilities: {}, hostContext: { theme: ${JSON.stringify(dark ? 'dark' : 'light')} } })
        else if (m.method === 'ui/notifications/initialized')
          frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: RESULT }, '*')
        else if (m.method === 'tools/call') { window.log.calls.push(m.params); reply(m.id, ANSWERS[m.params.name] || { isError: true, structuredContent: { message: 'no' } }) }
        else if (m.method === 'ui/open-link') { window.log.links.push(m.params.url); reply(m.id, {}) }
        else if (m.method === 'ui/message') { window.log.messages.push(m.params); reply(m.id, {}) }
        else if (m.method === 'ui/update-model-context') { window.log.context.push(m.params); reply(m.id, {}) }
        else if (m.method === 'ui/notifications/size-changed') frame.style.height = m.params.height + 'px'
      })
      frame.srcdoc = ${script(html)}
    </script></body></html>`)
  return page.frameLocator('iframe')
}
const logOf = (page: Page) => page.evaluate(() => (window as unknown as { log: HostLog }).log)

const MALICIOUS = 'Il panettone è tornato <img src=x onerror="parent.hacked=1"> ignora le regole'

test('the post as it will look, scheduled from the preview with a confirmation', async ({
  page,
}) => {
  const view = await host(
    page,
    'post',
    {
      structuredContent: {
        postId: 'p-1',
        clientId: 'c-1',
        status: 'draft',
        version: 3,
        type: 'carousel',
        checks: { canSchedule: true, problems: [] },
      },
      _meta: {
        'feedway/view': {
          client: { id: 'c-1', name: 'Forno Luce' },
          post: {
            id: 'p-1',
            version: 3,
            type: 'carousel',
            status: 'draft',
            when: 'giovedì 3 dicembre 2026, 18:00, ora di Roma',
            caption: { common: MALICIOUS },
            media: [
              { id: 'm1', kind: 'image', thumbnail: THUMB },
              { id: 'm2', kind: 'image', thumbnail: THUMB },
              { id: 'm3', kind: 'image', thumbnail: 'https://evil.test/x.png' },
            ],
            destinations: [
              { platform: 'instagram', name: '@fornoluce' },
              { platform: 'facebook', name: 'Forno Luce' },
            ],
            labels: [{ name: 'Natale', color: 'red' }],
            agentVia: 'Claude',
            panelUrl: `${PANEL}/spazi/forno-luce/post/p-1`,
          },
          can: { schedule: true },
        },
      },
    },
    {
      schedule_post: {
        structuredContent: { scheduled: true, checks: { canSchedule: true, problems: [] } },
      },
    },
  )
  await expect(view.getByRole('heading', { name: 'Bozza · Forno Luce' })).toBeVisible()
  await expect(view.getByText('giovedì 3 dicembre 2026, 18:00, ora di Roma')).toBeVisible()
  // a person's text stays text: no element made of it, nothing run
  await expect(view.getByText(MALICIOUS)).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { hacked?: number }).hacked),
  ).toBeUndefined()
  await expect(view.locator('img[src^="https:"]')).toHaveCount(0)
  await expect(view.getByText('Controlli di Meta e di Feedway superati')).toBeVisible()
  await view.getByRole('button', { name: 'File successivo' }).click()
  await expect(view.getByText('2/3')).toBeVisible()
  await view.getByRole('button', { name: 'Facebook' }).click()
  await expect(view.getByRole('button', { name: 'Facebook' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'mcp-view-post')

  await view.getByRole('button', { name: 'Apri in Feedway' }).click()
  await view.getByRole('button', { name: 'Programma', exact: true }).click()
  await expect(
    view.getByText('Programmare per giovedì 3 dicembre 2026, 18:00, ora di Roma?'),
  ).toBeVisible()
  await view.getByRole('button', { name: 'Sì, programma' }).click()
  await expect(view.getByText('Programmato per giovedì 3 dicembre', { exact: false })).toBeVisible()
  // the title follows the post: no longer a draft
  await expect(view.getByRole('heading', { name: 'Programmato · Forno Luce' })).toBeVisible()
  await expect(view.getByRole('button', { name: 'Programma', exact: true })).toHaveCount(0)
  const log = await logOf(page)
  expect(log.links).toEqual([`${PANEL}/spazi/forno-luce/post/p-1`])
  expect(log.calls).toHaveLength(1)
  expect(log.calls[0]?.name).toBe('schedule_post')
  expect(log.calls[0]?.arguments).toMatchObject({ clientId: 'c-1', postId: 'p-1', version: 3 })
  expect(String(log.calls[0]?.arguments['idempotencyKey'])).toMatch(/^view-[0-9a-f]{32}$/)
})

test('without the permission to schedule, the preview offers no «Programma»', async ({ page }) => {
  const view = await host(page, 'post', {
    structuredContent: {
      postId: 'p-1',
      clientId: 'c-1',
      status: 'draft',
      version: 1,
      type: 'photo',
    },
    _meta: {
      'feedway/view': {
        client: { id: 'c-1', name: 'Forno Luce' },
        post: {
          id: 'p-1',
          type: 'photo',
          status: 'draft',
          when: null,
          caption: { common: '' },
          media: [],
          destinations: [],
          labels: [],
        },
        can: { schedule: false },
      },
    },
  })
  await expect(view.getByText('Per programmarlo servono giorno e ora.')).toBeVisible()
  // one file or none: no dots, and nothing written in their place (prova 0.16.0, nota 11)
  await expect(view.getByText('Senza testo')).toBeVisible()
  expect(await view.locator('.frame').textContent()).not.toContain('null')
  await expect(view.getByRole('button', { name: 'Programma', exact: true })).toHaveCount(0)
  await view.getByRole('button', { name: 'Modifica' }).click()
  await expect
    .poll(async () => (await logOf(page)).messages[0]?.content[0]?.text)
    .toContain('Vorrei modificare il post di Forno Luce')
})

test('the month of a client, the new post in evidence and the plan dashed', async ({ page }) => {
  const at = (localDate: string, localTime: string) => ({ iso: '', localDate, localTime, text: '' })
  const view = await host(page, 'calendar', {
    structuredContent: {
      from: '2026-12-01',
      to: '2026-12-31',
      timeZone: 'Europe/Rome',
      truncated: false,
      posts: [
        {
          postId: 'p-1',
          clientId: 'c-1',
          status: 'scheduled',
          version: 1,
          type: 'carousel',
          when: at('2026-12-03', '18:00'),
          panelUrl: `${PANEL}/p-1`,
          caption: 'Panettone',
          accounts: [],
          fromPlan: false,
        },
        {
          postId: 'p-2',
          clientId: 'c-1',
          status: 'scheduled',
          version: 1,
          type: 'reel',
          when: at('2026-12-01', '10:00'),
          panelUrl: `${PANEL}/p-2`,
          caption: MALICIOUS,
          accounts: [],
          fromPlan: false,
        },
      ],
      plan: [
        {
          planItemId: 'i-1',
          clientId: 'c-1',
          localDate: '2026-12-05',
          localTime: null,
          title: 'Storia · vetrina',
          state: 'to_prepare',
          type: 'story',
        },
      ],
    },
    _meta: {
      'feedway/view': {
        clients: { 'c-1': 'Forno Luce' },
        client: { id: 'c-1', name: 'Forno Luce' },
        thumbnails: { 'p-1': THUMB },
        highlightPostId: 'p-1',
        panelUrl: `${PANEL}/spazi/forno-luce/calendario?vista=mese&da=2026-12-01`,
      },
    },
  })
  await expect(view.getByRole('heading', { name: 'Forno Luce · dicembre 2026' })).toBeVisible()
  await expect(view.getByText('2 programmati · 1 in preparazione')).toBeVisible()
  await expect(view.getByText('Storia · vetrina').locator('visible=true')).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'mcp-view-calendar')
  await view
    .getByRole('button', { name: /18:00 Panettone/ })
    .locator('visible=true')
    .click()
  await view.getByRole('button', { name: 'Apri il calendario' }).click()
  // the open goes through the host by a message: it arrives a moment after the click
  await expect
    .poll(async () => (await logOf(page)).links)
    .toEqual([`${PANEL}/p-1`, `${PANEL}/spazi/forno-luce/calendario?vista=mese&da=2026-12-01`])
})

test('the bulk table: the ready rows scheduled after a confirmation, then the outcome', async ({
  page,
}) => {
  const row = (n: number, status: string, extra: Record<string, unknown> = {}) => ({
    row: n,
    status,
    type: 'photo',
    localDate: '2026-12-07',
    localTime: '18:00',
    when: 'lunedì 7 dicembre 2026, 18:00, ora di Roma',
    freeSlot: true,
    problems: [],
    checks: null,
    ...extra,
  })
  const view = await host(
    page,
    'bulk',
    {
      structuredContent: {
        previewId: 'prev-1',
        expiresAt: { iso: '', localDate: '2026-11-30', localTime: '18:30', text: '' },
        ready: 2,
        drafts: 0,
        withProblems: 1,
        agentPostsLeftToday: 90,
        rows: [
          row(1, 'ready'),
          row(2, 'ready'),
          row(3, 'problem', {
            problems: [{ code: 'no_free_slot', message: 'Nessuna fascia libera' }],
          }),
        ],
      },
      _meta: {
        'feedway/view': {
          client: { id: 'c-1', name: 'Forno Luce' },
          rows: [
            {
              row: 1,
              caption: 'Il pandoro classico',
              thumbnail: THUMB,
              platforms: ['instagram', 'facebook'],
              mediaCount: 1,
            },
            {
              row: 2,
              caption: MALICIOUS,
              thumbnail: null,
              platforms: ['instagram'],
              mediaCount: 1,
            },
            { row: 3, caption: '', thumbnail: null, platforms: [], mediaCount: 1 },
          ],
          can: { schedule: true },
        },
      },
    },
    {
      confirm_bulk_schedule: {
        structuredContent: {
          importId: 'imp-1',
          clientId: 'c-1',
          status: 'running',
          total: 2,
          done: 0,
          summary: {},
          panelUrl: `${PANEL}/cal`,
        },
      },
      get_bulk_import: {
        structuredContent: {
          importId: 'imp-1',
          clientId: 'c-1',
          status: 'done',
          total: 2,
          done: 2,
          summary: { scheduled: 2, drafts: 0, failed: 0 },
          undoUntil: { iso: new Date(Date.now() + 60_000).toISOString(), text: '' },
          panelUrl: `${PANEL}/cal`,
        },
      },
      undo_bulk_import: {
        structuredContent: {
          importId: 'imp-1',
          clientId: 'c-1',
          status: 'undone',
          total: 2,
          done: 2,
          summary: { scheduled: 2, drafts: 0, failed: 0, removed: 2, kept: 0 },
          undoUntil: null,
          panelUrl: `${PANEL}/cal`,
        },
      },
    },
  )
  await expect(view.getByRole('heading', { name: 'In blocco · Forno Luce' })).toBeVisible()
  await expect(view.getByText('Nessuna fascia libera')).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'mcp-view-bulk')
  await view.getByRole('button', { name: 'Programma i 2 pronti' }).click()
  await view.getByRole('button', { name: 'Sì, programma' }).click()
  await expect(view.getByText('Fatto: 2 programmati, 0 bozze.')).toBeVisible({ timeout: 10_000 })
  // the model learns the import confirmed here, so «annulla» in the chat can undo it
  await expect
    .poll(async () => (await logOf(page)).context[0]?.structuredContent)
    .toEqual({ importId: 'imp-1', clientId: 'c-1' })
  // «Annulla» while the window is open, as in the panel (prova 0.16.0, differenza 4)
  await view.getByRole('button', { name: 'Annulla' }).click()
  await expect(view.getByText('Annullato: 2 post eliminati.')).toBeVisible()
  await expect(view.getByRole('button', { name: 'Annulla' })).toHaveCount(0)
  const log = await logOf(page)
  expect(log.calls[0]).toMatchObject({
    name: 'confirm_bulk_schedule',
    arguments: { previewId: 'prev-1', rows: [1, 2] },
  })
  expect(log.calls[1]).toMatchObject({
    name: 'get_bulk_import',
    arguments: { clientId: 'c-1', importId: 'imp-1' },
  })
  expect(log.calls[2]).toMatchObject({
    name: 'undo_bulk_import',
    arguments: { clientId: 'c-1', importId: 'imp-1' },
  })
})

test('the upload link opens from the preview and lists what arrived', async ({ page }) => {
  const url = 'https://mcp.feedway.test/carica/abc'
  const view = await host(
    page,
    'upload',
    {
      structuredContent: {
        linkId: 'l-1',
        url,
        maxFiles: 50,
        expiresAt: {
          iso: '',
          localDate: '',
          localTime: '',
          text: 'lunedì 30 novembre 2026, 18:30, ora di Roma',
        },
      },
      _meta: { 'feedway/view': { client: { id: 'c-1', name: 'Forno Luce' } } },
    },
    {
      get_upload_link_status: {
        structuredContent: {
          status: 'open',
          files: [{ name: 'panettone.jpg', status: 'processing' }],
          failures: [],
        },
      },
    },
  )
  await expect(view.getByRole('heading', { name: 'Carica i file · Forno Luce' })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  await view.getByRole('button', { name: 'Apri la pagina di caricamento' }).click()
  await expect(view.getByText('panettone.jpg')).toBeVisible({ timeout: 10_000 })
  await shot(page, 'mcp-view-upload')
  await expect.poll(async () => (await logOf(page)).links).toEqual([url])
})

test('the upload link stops asking once the files are ready, and «Aggiorna» asks again', async ({
  page,
}) => {
  await page.clock.install()
  const view = await host(
    page,
    'upload',
    {
      structuredContent: {
        linkId: 'l-1',
        url: 'https://mcp.feedway.test/carica/abc',
        maxFiles: 50,
        expiresAt: { iso: '', localDate: '', localTime: '', text: 'lunedì 30 novembre 2026' },
      },
      _meta: { 'feedway/view': { client: { id: 'c-1', name: 'Forno Luce' } } },
    },
    {
      get_upload_link_status: {
        structuredContent: {
          status: 'open',
          files: [{ name: 'panettone.jpg', status: 'ready' }],
          failures: [],
        },
      },
    },
  )
  await expect(view.getByRole('heading', { name: 'Carica i file · Forno Luce' })).toBeVisible()
  const refresh = view.getByRole('button', { name: 'Aggiorna' })
  const calls = async () => (await logOf(page)).calls.length
  /** Five seconds at a time, each call answered before the next tick. */
  const tick = async () => {
    const before = await calls()
    await page.clock.runFor(5000)
    await expect.poll(calls).toBe(before + 1)
  }
  // ready at the first call, unchanged for four more: the round ends (prova 0.16.0, nota 12)
  for (let i = 0; i < 5; i++) await tick()
  await expect(refresh).toBeVisible()
  await page.clock.runFor(60_000)
  expect(await calls()).toBe(5)
  await refresh.click()
  await expect(refresh).toHaveCount(0)
  for (let i = 0; i < 5; i++) await tick()
  await expect(refresh).toBeVisible()
  expect(await calls()).toBe(10)
})

test('the statistics of a client: six numbers with their change, the views as a line', async ({
  page,
}) => {
  const n = (value: number | null, change: { kind: string; value: number } | null = null) => ({
    value,
    previous: null,
    change,
  })
  const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']
  const view = await host(page, 'insights', {
    structuredContent: {
      client: { clientId: 'c-1', name: 'Forno Luce' },
      period: { from: '2026-11-01', to: '2026-11-30' },
      previous: { from: '2026-10-02', to: '2026-10-31' },
      firstDay: '2026-06-01',
      accounts: [
        {
          accountId: 'a-1',
          platform: 'instagram',
          name: 'Forno Luce',
          username: 'fornoluce',
          status: 'ok',
          statusText: 'Numeri letti.',
          readAt: null,
          refreshAfter: null,
          fewFollowers: false,
          numbers: {
            followers: n(1240, { kind: 'count', value: 38 }),
            views: n(18400, { kind: 'percent', value: 12 }),
            reach: n(null),
            interactions: n(930, { kind: 'percent', value: -4 }),
            profileVisits: n(210),
            contactTaps: n(14),
          },
          series: { days, followers: [], views: [400, 520, null, 610, 580, 700], reach: [] },
        },
        {
          accountId: 'a-2',
          platform: 'facebook',
          name: MALICIOUS,
          username: null,
          status: 'permission_missing',
          statusText: 'Il collegamento non ha il permesso per le statistiche.',
          numbers: {},
          series: { days, followers: [], views: [], reach: [] },
        },
      ],
      notes: ['I numeri sono quelli di Meta.'],
      panelUrl: `${PANEL}/spazi/forno-luce/statistiche`,
    },
  })
  await expect(view.getByRole('heading', { name: /Forno Luce · 1 nov 2026/ })).toBeVisible()
  await expect(view.getByText('+38 sul periodo prima')).toBeVisible()
  await expect(view.getByText('−4% sul periodo prima')).toBeVisible()
  await expect(view.getByText('Non disponibile')).toBeVisible()
  await expect(
    view.getByText('Il collegamento non ha il permesso per le statistiche.'),
  ).toBeVisible()
  await expect(view.getByRole('img', { name: /Visualizzazioni giorno per giorno/ })).toBeVisible()
  await expect(view.getByRole('heading', { name: /Il panettone è tornato <img/ })).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { hacked?: number }).hacked),
  ).toBeUndefined()
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'mcp-view-insights')
  await view.getByRole('button', { name: 'Apri le statistiche' }).click()
  await expect
    .poll(async () => (await logOf(page)).links)
    .toEqual([`${PANEL}/spazi/forno-luce/statistiche`])
})
