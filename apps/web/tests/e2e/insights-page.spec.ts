import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { assignAccount, connectedAgency, newWorkspace, send } from './support/meta.ts'
import { classicScrollbar } from './support/scrollbar.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'

// The client's «Statistiche» (plan 12b, S3 and S4): the numbers of a profile with their charts
// and best posts, «Tutti» with a row a profile, the numbers still arriving, the export dialog;
// every view without axe violations and without a horizontal scroll.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page, isMobile }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 })
})

const axe = (page: Page) =>
  new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
const shots = process.env.E2E_SCREENSHOTS
const shot = (page: Page, name: string, isMobile: boolean) =>
  shots
    ? page.screenshot({
        path: `${shots}/${name}${isMobile ? '-telefono' : ''}.png`,
        fullPage: true,
      })
    : Promise.resolve()

/** The agency's day (Rome) as `YYYY-MM-DD`, `days` from today. */
function romeDay(days = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** 120 days of numbers of an account, as the collection keeps them, and the totals of 28 days. */
async function history(organizationId: string, accountId: string, platform: string) {
  for (let n = 1; n <= 120; n++) {
    const wave = Math.round(40 * Math.sin(n / 4))
    const metrics =
      platform === 'instagram'
        ? {
            views: 420 + wave + (n % 7) * 15,
            reach: 260 + Math.round(wave / 2) + (n % 7) * 9,
            total_interactions: 38 + (n % 5) * 3,
            profile_views: 21 + (n % 3),
            profile_links_taps: 4 + (n % 2),
            likes: 26 + (n % 4),
            comments: 6,
            shares: 3,
            saves: 3,
          }
        : {
            page_media_view: 210 + wave,
            page_total_media_view_unique: 150 + Math.round(wave / 2),
            page_post_engagements: 14 + (n % 4),
          }
    await adminQuery(
      `insert into account_stats_daily (organization_id, social_account_id, day, followers,
                                        metrics, fetched_at)
       values ($1, $2, $3, $4, $5, now() - interval '1 hour')`,
      [organizationId, accountId, romeDay(-n), 2400 - n * 3, JSON.stringify(metrics)],
    )
  }
  for (const [period, from, to, reach] of [
    ['last_28', -28, -1, 5120],
    ['custom', -56, -29, 4710],
  ] as const)
    await adminQuery(
      `insert into account_stats_period (organization_id, social_account_id, period, from_day,
                                         to_day, metrics, fetched_at)
       values ($1, $2, $3, $4, $5, $6, now() - interval '1 hour')`,
      [
        organizationId,
        accountId,
        period,
        romeDay(from),
        romeDay(to),
        JSON.stringify(
          platform === 'instagram' ? { reach } : { page_total_media_view_unique: reach },
        ),
      ],
    )
  await adminQuery(
    `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                         last_status, history_done, media_done)
     values ($1, $2, now() - interval '1 hour', 'ok', true, true)`,
    [organizationId, accountId],
  )
}

/** Five published posts of the account, with their numbers. */
async function posts(organizationId: string, accountId: string) {
  const kinds = ['reel', 'carousel', 'image', 'reel', 'story']
  for (const [i, kind] of kinds.entries())
    await adminQuery(
      `insert into post_stats (id, organization_id, social_account_id, external_media_id,
                               media_type, published_at, permalink, metrics, fetched_at)
       values ($1, $2, $3, $4, $5, now() - ($6::int * interval '1 day'),
               'https://www.instagram.com/p/forno/', $7, now() - interval '1 hour')`,
      [
        randomUUID(),
        organizationId,
        accountId,
        `1790${String(i)}${randomUUID().slice(0, 6)}`,
        kind,
        3 + i * 4,
        JSON.stringify({
          views: 1800 - i * 260,
          reach: 1300 - i * 180,
          total_interactions: 140 - i * 22,
          likes: 98 - i * 15,
          comments: 12 - i,
          shares: 9 - i,
          saved: 21 - i * 3,
        }),
      ],
    )
}

async function client(page: Page, opts: { data: boolean }) {
  const owner = await newPerson('Sara Statistiche', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const ws = await newWorkspace(page.request, org, 'Forno Luce')
  const [{ id: organizationId } = { id: '' }] = await adminQuery<{ id: string }>(
    'select id from organizations where slug = $1',
    [org],
  )
  const accounts = await adminQuery<{ id: string; platform: string }>(
    `select id, platform from social_accounts where organization_id = $1 order by platform desc`,
    [organizationId],
  )
  const ig = accounts.find((a) => a.platform === 'instagram')
  const fb = accounts.find((a) => a.platform === 'facebook')
  if (!ig || !fb) throw new Error('the mock gives an Instagram account and a Page')
  for (const a of [ig, fb]) await assignAccount(page.request, org, ws.id, a.id)
  if (opts.data) {
    await history(organizationId, ig.id, 'instagram')
    await history(organizationId, fb.id, 'facebook')
    await posts(organizationId, ig.id)
  }
  return {
    url: `/${org}/spazi/${ws.slug}/statistiche`,
    org,
    organizationId,
    workspaceId: ws.id,
    ig,
    fb,
  }
}

async function checked(page: Page, isMobile: boolean) {
  expect((await axe(page)).violations).toEqual([])
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(isMobile ? 412 : 1440)
}

// 0.21.5 trial, 5.A.6: at 1024 px the name's column shrank to nothing, and two Instagram
// profiles could not be told apart
test('«Per profilo» on a laptop: the names have room and no number leaves its column', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'computer widths only')
  const { url, organizationId, ig, fb } = await client(page, { data: true })
  await adminQuery('update social_accounts set username = $2 where id = $1', [
    ig.id,
    'forno.luce.bologna',
  ])
  // the widest real numbers: a big Page and posts with stories
  await adminQuery(
    `update account_stats_daily set followers = 1240000 + followers
      where organization_id = $1 and social_account_id = $2`,
    [organizationId, fb.id],
  )
  for (const width of [1024, 1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(url)
    await expect(page.locator('[data-ready]')).toBeAttached()
    const table = page.getByRole('table', { name: 'Per profilo' })
    await expect(table.locator('[data-insights-profile-row]')).toHaveCount(2)
    await classicScrollbar(page)
    if (width === 1024) await shot(page, 'statistiche-tutti-1024', false)
    const name = table.getByRole('button', { name: '@forno.luce.bologna' })
    await expect(name).toHaveAttribute('aria-label', '@forno.luce.bologna')
    expect(
      await name.evaluate((el) => el.clientWidth),
      `the name has room at ${String(width)}`,
    ).toBeGreaterThanOrEqual(120)
    expect(
      await name.locator('b').evaluate((el) => el.scrollHeight - el.clientHeight),
      `the name is whole at ${String(width)}`,
    ).toBeLessThanOrEqual(1)
    const outside = await table
      .getByRole('columnheader')
      .or(table.getByRole('cell'))
      .evaluateAll((cells) =>
        cells.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent),
      )
    expect(outside, `cells wider than their column at ${String(width)}`).toEqual([])
  }
})

test('a profile: numbers, charts and the best posts; «Tutti»: a row a profile', async ({
  page,
  isMobile,
}) => {
  const { url, ig } = await client(page, { data: true })
  await page.goto(`${url}?account=${ig.id}`)
  await expect(page.locator('[data-ready]')).toBeAttached()
  const tiles = page.locator('[data-insights-tiles]')
  await expect(tiles).toContainText('Visualizzazioni')
  await expect(tiles).toContainText('Copertura')
  await expect(tiles).toContainText('5.120')
  await expect(page.locator('[data-insights-best]').first()).toBeVisible()
  await checked(page, isMobile)
  await shot(page, 'statistiche-profilo', isMobile)

  await page.goto(url)
  await expect(page.locator('[data-ready]')).toBeAttached()
  await expect(page.locator('[data-insights-profile-row]')).toHaveCount(2)
  await checked(page, isMobile)
  await shot(page, 'statistiche-tutti', isMobile)

  await page.locator('[data-insights-export]').click()
  const dialog = page.locator('[data-insights-export-dialog]')
  await expect(dialog).toBeVisible()
  await expect(page.locator('[data-insights-csv]')).toBeVisible()
  // the dialog's opening, ended: its colours are measured as they stay
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  )
  await checked(page, isMobile)
  await shot(page, 'statistiche-esporta', isMobile)
})

test('a round that failed after the last good one is told next to «Aggiornate»', async ({
  page,
  isMobile,
}) => {
  const { url, ig, fb } = await client(page, { data: true })
  const round = (status: string) =>
    adminQuery(
      `insert into insights_account_state (organization_id, social_account_id, last_round_at,
                                           last_status)
       select organization_id, id, now(), $2 from social_accounts where id = any($1::uuid[])
       on conflict (organization_id, social_account_id) do update
         set last_round_at = excluded.last_round_at, last_status = excluded.last_status`,
      [[ig.id, fb.id], status],
    )
  const line = page.locator('[data-insights-refresh]')
  await round('ok')
  await page.goto(`${url}?account=${ig.id}`)
  await expect(page.locator('[data-ready]')).toBeAttached()
  await expect(line).toContainText('Aggiornate oggi')
  await expect(line).not.toContainText('non riuscita')

  await round('unavailable')
  await page.reload()
  await expect(page.locator('[data-ready]')).toBeAttached()
  await expect(line).toContainText('ultima lettura non riuscita oggi')
  await checked(page, isMobile)
  await shot(page, 'statistiche-lettura-non-riuscita', isMobile)
})

test('numbers still arriving: the page says so, without empty charts', async ({
  page,
  isMobile,
}) => {
  const { url } = await client(page, { data: false })
  await page.goto(url)
  await expect(page.locator('[data-insights-arriving]')).toBeVisible()
  await checked(page, isMobile)
  await shot(page, 'statistiche-in-arrivo', isMobile)
})

test('the statistics in the client’s link, when the agency turns them on', async ({
  page,
  isMobile,
}) => {
  test.skip(!process.env.E2E_PUBLIC_URL, 'public entry not available')
  const { org, workspaceId, ig } = await client(page, { data: true })
  const api = `/api/v1/orgs/${org}/workspaces/${workspaceId}`
  await send(page.request, 'PUT', `${api}/insights/link`, {
    enabled: true,
    accounts: [ig.id],
    sections: ['numbers', 'followers', 'views', 'best'],
  })
  const link = (await send(page.request, 'POST', `${api}/share-links`, {
    label: 'Per il forno',
  })) as {
    url: string
  }
  await page.goto(link.url)
  const section = page.locator('section.stats')
  await expect(section).toContainText('Statistiche')
  await expect(section).toContainText('5.120')
  await checked(page, isMobile)
  await shot(page, 'statistiche-link', isMobile)
})

test('the report: A4 pages with the chosen sections, readable, and a PDF from Chromium', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'the report is printed from a computer')
  const { url } = await client(page, { data: true })
  const [, org, , slug] = url.split('/')
  const report = (sections: string) =>
    `/stampa/${org ?? ''}/${slug ?? ''}/report?periodo=last_28&sezioni=${sections}`
  await page.goto(report('numbers,followers,views,interactions,types,best'))
  await expect(page.locator('.sheet').first()).toBeVisible()
  const full = await page.locator('.sheet').count()
  expect(full).toBeGreaterThanOrEqual(2)
  expect((await axe(page)).violations).toEqual([])
  // every picture the sheets ask for is there (logos, marks, thumbnails)
  const broken = await page.evaluate(() =>
    [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src),
  )
  expect(broken).toEqual([])
  await shot(page, 'statistiche-report', false)
  const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
  expect(pages).toBe(full)

  // fewer sections, fewer pages
  await page.goto(report('numbers'))
  await expect(page.locator('.sheet').first()).toBeVisible()
  expect(await page.locator('.sheet').count()).toBeLessThan(full)
})

// review of the 0.19.0, 2.1.1, 2.1.6 and 2.3.4
test('opened on a profile from its address: the profiles, the export, a partial period', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 375, height: 812 })
  const { url, ig, fb } = await client(page, { data: true })
  // this year starts before the 120 days kept: partial
  await page.goto(`${url}?account=${ig.id}&periodo=this_year`)
  await expect(page.locator('[data-ready]')).toBeAttached()
  await expect(page.locator('[data-insights-export]')).toBeEnabled()
  await expect(page.locator('[data-insights-tools]')).toContainText('Tutti')
  await expect(page.locator('[data-insights-partial]')).toContainText('Parziale: dati dal')
  await checked(page, isMobile)
  // the table of the charts for screen readers does not widen the phone's page
  if (isMobile)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await shot(page, 'statistiche-parziale', isMobile)

  await page.reload()
  await expect(page.locator('[data-ready]')).toBeAttached()
  await expect(page.locator('[data-insights-export]')).toBeEnabled()
  await page.locator('[data-insights-export]').click()
  // both profiles of the client, whatever the fake Graph API named them
  const names = await adminQuery<{ name: string }>(
    `select case when platform = 'instagram' and username is not null then '@' || username
            else name end as name
     from social_accounts where id = any($1::uuid[])`,
    [[ig.id, fb.id]],
  )
  for (const { name } of names)
    await expect(page.locator('[data-insights-export-dialog]')).toContainText(name)
})

// review of the 0.19.0, 2.3.6: the new numbers came only on reloading the page
test('«Aggiorna»: the new numbers come without reloading', async ({ page }) => {
  const { url, ig, fb } = await client(page, { data: true })
  // the round asked is the worker's: here it ends when the test writes it
  await page.route('**/insights/refresh', (route) =>
    route.fulfill({
      json: { status: 'queued', refreshAfter: new Date(Date.now() + 300_000).toISOString() },
    }),
  )
  await page.goto(`${url}?account=${ig.id}`)
  await expect(page.locator('[data-ready]')).toBeAttached()
  const line = page.locator('[data-insights-refresh]')
  const before = await line.textContent()
  await line.getByRole('button').click()
  await expect(page.getByText('Chiesto a Meta')).toBeVisible()
  await adminQuery(
    `update insights_account_state set last_round_at = now() + interval '2 minutes'
     where social_account_id = any($1::uuid[])`,
    [[ig.id, fb.id]],
  )
  await expect(page.getByText('Chiesto a Meta')).toBeHidden({ timeout: 20_000 })
  expect(await line.textContent()).not.toBe(before)
})
