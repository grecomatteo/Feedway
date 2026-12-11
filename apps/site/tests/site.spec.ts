import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/** The home page once the tabs work: before that every panel is visible, as without JavaScript. */
async function gotoHome(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('tabpanel')).toHaveCount(1)
}

const PAGES = [
  '/',
  '/privacy/',
  '/cancellazione-dati/',
  '/termini/',
  '/richiedi-una-demo/',
  '/richiedi-una-demo/inviata/',
]

// The site follows the device's theme (spec §14.5): every page is checked in both.
for (const colorScheme of ['light', 'dark'] as const)
  for (const path of [...PAGES, '/pagina-che-non-esiste/']) {
    test(`${path} in ${colorScheme} has no accessibility violations and no horizontal scroll`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme })
      await page.goto(path)
      await expect(page.locator('h1')).toHaveCount(1)
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
      expect(
        results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`),
      ).toEqual([])
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)
    })
  }

test('the home page has no accessibility violations with the animations running', async ({
  page,
}) => {
  await page.goto('/')
  await page.locator('#pubblicazione').scrollIntoViewIfNeeded()
  await page.locator('footer').scrollIntoViewIfNeeded()
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    // mid-scroll, scrubbed elements are half faded in: contrast is checked in the final state above
    .disableRules(['color-contrast'])
    .analyze()
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`),
  ).toEqual([])
})

test('every internal link and image of every page resolves', async ({ page, request }) => {
  const seen = new Set<string>()
  for (const path of PAGES) {
    await page.goto(path)
    const urls = await page.evaluate(() => [
      ...[...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') ?? ''),
      ...[...document.querySelectorAll('img[src], source[srcset]')].map(
        (i) => i.getAttribute('src') ?? i.getAttribute('srcset') ?? '',
      ),
    ])
    for (const url of urls) {
      if (!url.startsWith('/') || seen.has(url)) continue
      seen.add(url)
      const res = await request.get(url.replace(/#.*$/, ''))
      expect(res.status(), url).toBe(200)
    }
  }
  expect(seen.size).toBeGreaterThan(5)
})

test('the site sets no cookie and asks no other host', async ({ page, context }) => {
  const hosts = new Set<string>()
  page.on('request', (r) => hosts.add(new URL(r.url()).host))
  for (const path of PAGES) await page.goto(path)
  expect([...hosts]).toEqual(['127.0.0.1:3102'])
  expect(await context.cookies()).toEqual([])
})

test('the privacy notice says how to request deletion and which Meta data Feedway keeps', async ({
  page,
}) => {
  await page.goto('/privacy/')
  await expect(
    page.getByRole('heading', { name: 'Come chiedere la cancellazione dei dati' }),
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: 'Cancellazione dei dati', exact: true }).first(),
  ).toHaveAttribute('href', '/cancellazione-dati')
  await expect(page.getByText('codice di accesso', { exact: false }).first()).toBeVisible()
  await page.goto('/cancellazione-dati/')
  await expect(page.getByRole('heading', { name: '2. Chiedi la cancellazione' })).toBeVisible()
})

test('«Accedi» leads to the panel on the domain, also from a missing page', async ({ page }) => {
  for (const path of ['/', '/pagina-che-non-esiste/']) {
    await page.goto(path)
    const signIn = page.getByRole('link', { name: 'Accedi' }).first()
    await expect(signIn).toBeVisible()
    await expect(signIn).toHaveAttribute('href', 'https://app.feedway.it/accedi')
  }
})

test('the header fits a 320 px phone without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  for (const path of ['/', '/privacy/']) {
    await page.goto(path)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  }
})

test('every «Richiedi una demo» leads to the form, and nothing offers to sign up or buy', async ({
  page,
}) => {
  await page.goto('/')
  const ctas = page.getByRole('link', { name: 'Richiedi una demo' })
  expect(await ctas.count()).toBeGreaterThanOrEqual(2)
  for (const href of await ctas.evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
    expect(href).toBe('/richiedi-una-demo')
  }
  await expect(page.getByText(/registrati|iscriviti|acquista|prova gratis/i)).toHaveCount(0)
})

test('the demo form names each wrong field under it', async ({ page }) => {
  await page.goto('/richiedi-una-demo/')
  await page.getByLabel('Email').fill('paola')
  await page.getByRole('button', { name: 'Invia la richiesta' }).click()
  await expect(page.getByText('Scrivilo qui, ci serve per risponderti.')).toHaveCount(2)
  await expect(page.getByText('Controlla l’email')).toBeVisible()
  await expect(page.getByLabel('Nome e cognome')).toBeFocused()
})

test('the demo form shows the confirmation after a send the function accepts', async ({ page }) => {
  await page.route('**/api/richiesta-demo', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }),
  )
  await page.goto('/richiedi-una-demo/')
  await page.getByLabel('Nome e cognome').fill('Paola Rossi')
  await page.getByLabel('Agenzia').fill('Studio Aurora')
  await page.getByLabel('Email').fill('paola@example.com')
  await page.getByRole('button', { name: 'Invia la richiesta' }).click()
  await expect(
    page.getByRole('heading', { name: 'Richiesta inviata, ti scriviamo noi' }),
  ).toBeVisible()
  await expect(page.locator('#inviata')).toBeFocused()
})

test('the publication outcomes show four confirmed and one with a problem', async ({ page }) => {
  await page.goto('/')
  await page.locator('#pubblicazione').scrollIntoViewIfNeeded()
  await expect(page.getByText('4 confermate · 1 con problema')).toBeVisible()
  await expect(page.locator('[data-status="failed"]')).toHaveCount(1)
  await expect(page.locator('[data-status="confirmed"]')).toHaveCount(8)
})

test('planned features carry the «In arrivo» mark, shipped ones do not', async ({ page }) => {
  await gotoHome(page)
  await expect(page.getByRole('tabpanel')).toContainText('In arrivo')
  await page.getByRole('tab', { name: 'Pubblica e verifica' }).click()
  await expect(page.getByRole('tabpanel')).toContainText('Feed, caroselli, reel e storie')
  await expect(page.getByRole('tabpanel')).not.toContainText('In arrivo')
  await expect(page.locator('#cliente .soon-mark')).toHaveCount(1)
  // the client's uploads have shipped (0.20.0), the approvals have not
  const uploads = page.locator('#cliente li').filter({ hasText: 'Materiali caricati dal cliente' })
  await expect(uploads).toHaveCount(1)
  await expect(uploads).not.toContainText('In arrivo')
  await expect(page.locator('#chat')).toContainText('Feedway anche dalle chat')
  await expect(page.locator('#chat .soon-mark')).toHaveCount(0)
  await page.getByRole('tab', { name: 'Resta avvisato' }).click()
  await expect(page.getByRole('heading', { name: /lo sai subito/ })).not.toContainText('In arrivo')
  await expect(page.getByRole('tabpanel').locator('.soon-mark')).toHaveCount(1)
  await page.getByRole('tab', { name: 'Misura' }).click()
  await expect(page.getByRole('heading', { name: /Il report del mese/ })).not.toContainText(
    'In arrivo',
  )
  // the statistics and the report have shipped (0.19.0), the best time to post has not
  const misura = page.getByRole('tabpanel')
  await expect(misura.locator('.soon-mark')).toHaveCount(1)
  await expect(misura.getByRole('listitem').filter({ hasText: 'Orario migliore' })).toContainText(
    'In arrivo',
  )
})

test('the privacy notice names the statistics’ permissions and what Feedway keeps of them', async ({
  page,
}) => {
  await page.goto('/privacy/')
  await expect(page.getByText('instagram_manage_insights', { exact: true })).toBeVisible()
  await expect(page.getByText('read_insights', { exact: true })).toBeVisible()
  await expect(page.getByText(/Statistiche e anteprime dei post/)).toBeVisible()
})

test('the privacy notice covers the chats, the panel’s cookies and Access, and deletion covers the statistics', async ({
  page,
}) => {
  await page.goto('/privacy/')
  await expect(page.getByRole('heading', { name: 'Le chat collegate a Feedway' })).toBeVisible()
  await expect(page.getByText(/solo cookie tecnici/)).toBeVisible()
  await expect(page.getByText(/Cloudflare Access/).first()).toBeVisible()
  await page.goto('/cancellazione-dati/')
  await expect(page.getByText(/le statistiche e le anteprime dei post/)).toBeVisible()
})

test('the plan and the calendar have shipped, the calendar on Google or Apple has not', async ({
  page,
}) => {
  await gotoHome(page)
  await page.getByRole('tab', { name: 'Pianifica' }).click()
  await expect(page.getByRole('heading', { name: /scritto come su un’agenda/ })).not.toContainText(
    'In arrivo',
  )
  const panel = page.getByRole('tabpanel')
  await expect(panel).toContainText('Tanti post in blocco, anche da CSV o Excel')
  await expect(panel.locator('.soon-mark')).toHaveCount(1)
  await expect(panel.getByRole('listitem').filter({ hasText: 'Google o Apple' })).toContainText(
    'In arrivo',
  )
})

test('the trust list and the questions say the data is copied every night', async ({ page }) => {
  await gotoHome(page)
  await expect(page.locator('.trust li')).toHaveCount(6)
  await expect(page.locator('.trust')).toContainText('Una copia cifrata ogni notte')
  await page.getByText('E se il server si guasta?').click()
  await expect(page.getByText(/la prova ripristinandola/)).toBeVisible()
})

test('the product tabs move with the arrow keys', async ({ page }) => {
  await gotoHome(page)
  await page.getByRole('tab', { name: 'Pianifica' }).click()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Produci' })).toBeFocused()
  await expect(page.getByRole('tab', { name: 'Produci' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('End')
  await expect(page.getByRole('tab', { name: 'Misura' })).toBeFocused()
  await expect(page.getByRole('tabpanel')).toContainText('Il report del mese')
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('the home page is complete without the animations', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Tutta la tua agenzia, in un solo posto.',
    )
    await expect(page.locator('.stage-fallback')).toBeVisible()
    await expect(page.getByText('4 confermate · 1 con problema')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Domande frequenti' })).toBeVisible()
    await expect(page.getByRole('tabpanel')).toHaveCount(6)
    await expect(page.getByText('Le attività dell’agenzia, accanto ai post')).toBeVisible()
  })

  test('an invalid request says what to fix, not that the service is down', async ({ page }) => {
    await page.goto('/richiedi-una-demo/da-correggere/')
    await expect(page.getByRole('alert')).toContainText('Controlla nome, agenzia ed email')
    await page.goto('/richiedi-una-demo/non-inviata/')
    await expect(page.getByRole('alert')).toContainText('Riprova tra qualche minuto')
  })
})

test('the dark theme follows the device, with the panel colours', async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/privacy/')
  expect(await background()).toBe('rgb(251, 250, 248)')
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await background()).toBe('rgb(23, 22, 21)')
})

test('a missing page answers 404 in Italian with a way back', async ({ page }) => {
  const res = await page.goto('/pagina-che-non-esiste/')
  expect(res?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questa pagina non c’è')
  await expect(page.getByRole('link', { name: 'Torna alla pagina iniziale' })).toHaveAttribute(
    'href',
    '/',
  )
})

test('search engines get the canonical address, the structured data and a PNG preview', async ({
  page,
  request,
}) => {
  await page.goto('/privacy/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'it-IT')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /^https:\/\/[^/]+\/privacy\/$/,
  )
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1)

  await page.goto('/')
  const data = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}',
  ) as { '@graph': { '@type': string }[] }
  expect(data['@graph'].map((node) => node['@type'])).toEqual([
    'Organization',
    'SoftwareApplication',
  ])

  const image = await page.locator('meta[property="og:image"]').getAttribute('content')
  expect(image).toMatch(/\/brand\/og-feedway\.png$/)
  const png = await (await request.get(new URL(image ?? '').pathname)).body()
  // the PNG header: width and height are the two big-endian numbers after «IHDR»
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
})

test('a legal page lists its sections', async ({ page }) => {
  await page.goto('/termini/')
  // on the phone the list is folded above the text
  const fold = page.locator('.legal-toc-fold summary')
  if (await fold.isVisible()) await fold.click()
  const contents = page.getByRole('navigation', { name: 'In questa pagina' })
  await expect(contents.getByRole('link', { name: 'Legge e foro' })).toHaveAttribute(
    'href',
    '#legge',
  )
})

test('the CSP allows exactly the inline scripts of the generated pages', () => {
  const out = new URL('../.output/public/', import.meta.url)
  const headers = readFileSync(new URL('_headers', out), 'utf8')
  for (const file of ['index.html', 'privacy/index.html', '404.html']) {
    const html = readFileSync(new URL(file, out), 'utf8')
    for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/application\/(ld\+)?json/.test(m[1] ?? '')) continue
      const hash = createHash('sha256')
        .update(m[2] ?? '')
        .digest('base64')
      expect(headers, file).toContain(`'sha256-${hash}'`)
    }
  }
  expect(headers).toContain("frame-ancestors 'none'")
})
