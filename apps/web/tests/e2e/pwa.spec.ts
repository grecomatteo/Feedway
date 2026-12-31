import AxeBuilder from '@axe-core/playwright'
import { devices, expect, test, type Page } from '@playwright/test'
import { newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { openUserMenu } from './support/menu.ts'
import { settled } from './support/settled.ts'

// the other files block the service worker (playwright.config.ts): here it is under test
test.use({ baseURL: process.env.E2E_BASE_URL, serviceWorkers: 'allow' })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}

/** Waits until the service worker controls the page and has filled its cache. */
async function waitForWorker(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        if (!navigator.serviceWorker.controller) return 0
        const keys = await caches.keys()
        let count = 0
        for (const key of keys) count += (await (await caches.open(key)).keys()).length
        return count
      }),
    )
    .toBeGreaterThan(10)
}

const cachedPaths = (page: Page) =>
  page.evaluate(async () => {
    const paths: string[] = []
    for (const key of await caches.keys())
      for (const request of await (await caches.open(key)).keys())
        paths.push(new URL(request.url).pathname)
    return paths
  })

test('the service worker keeps only the panel files: no API answer, no media, no page', async ({
  page,
}) => {
  const owner = await newPerson('Pia Cache', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}`)
  // the second load is the first one the worker controls: its requests could reach the cache
  await waitForWorker(page)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

  const paths = await cachedPaths(page)
  expect(paths).toContain('/offline.html')
  expect(paths.some((path) => path.startsWith('/_nuxt/'))).toBe(true)
  for (const path of paths)
    expect(path, path).toMatch(/^\/(_nuxt\/(?!builds\/)|fonts\/|brand\/|offline\.html$)/)
})

test('without a network a page shows «Sei senza rete», and «Riprova» works once it is back', async ({
  page,
  context,
}) => {
  await page.goto('/accedi')
  await waitForWorker(page)

  await context.setOffline(true)
  await page.goto('/accedi/password-dimenticata')
  await expect(page.getByRole('heading', { name: 'Sei senza rete' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Feedway' }).filter({ visible: true })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])

  await context.setOffline(false)
  await page.getByRole('link', { name: 'Riprova' }).click()
  await expect(page.getByRole('heading', { name: 'Sei senza rete' })).toHaveCount(0)
  await expect(page).toHaveURL(/\/accedi\/password-dimenticata$/)
})

test('«Esci» empties the caches of the service worker', async ({ page, context }) => {
  const owner = await newPerson('Ugo Esce', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}`)
  await waitForWorker(page)

  const menu = await openUserMenu(page, 'Ugo Esce')
  // what the panel asks for from «Esci» on: the only files the cache may hold afterwards
  const asked = new Set<string>()
  context.on('request', (request) => asked.add(new URL(request.url()).pathname))
  await menu.getByRole('menuitem', { name: 'Esci' }).click()
  await expect(page).toHaveURL(/\/accedi/)
  await expect.poll(() => cachedPaths(page)).toContain('/offline.html')
  for (const path of await cachedPaths(page)) expect(asked, path).toContain(path)
})

test('a new version waits for «Ricarica», then takes over', async ({ page }) => {
  await page.goto('/accedi')
  await waitForWorker(page)

  // another script for the same scope is a new version to the browser (Playwright cannot route
  // the worker's own script, so the address changes instead of its bytes)
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js?next'))
  const notice = page.getByRole('status').filter({ hasText: "C'è una versione nuova" })
  await expect(notice).toBeVisible()
  // nothing changes until the person chooses
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).not.toMatch(
    /\?next$/,
  )
  expect((await axe(page)).violations).toEqual([])

  await notice.getByRole('button', { name: 'Ricarica' }).click()
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
    .toMatch(/\?next$/)
  await expect(notice).toHaveCount(0)
})

test.describe('«Installa l’app» on a phone', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, 'the entry is in the phone’s menu')
  })

  test('Android: the entry opens the browser’s own install', async ({ page }) => {
    const owner = await newPerson('Ada Installa', 'owner')
    await signInWithTotp(page.request, owner)
    await page.goto(`/${owner.organizationSlug}`)
    const menu = await openUserMenu(page, 'Ada Installa')
    await expect(menu.getByRole('menuitem', { name: "Installa l'app" })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    // what Chrome sends when the panel can be installed
    await page.evaluate(() => {
      const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: () => ((window as unknown as { prompted: boolean }).prompted = true),
        userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
      })
      window.dispatchEvent(event)
    })
    await openUserMenu(page, 'Ada Installa')
    await menu.getByRole('menuitem', { name: "Installa l'app" }).click()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted))
      .toBe(true)
  })
})

test.describe('«Installa l’app» on an iPhone', () => {
  test.use({ userAgent: devices['iPhone 15'].userAgent })

  test('the entry opens the steps for Safari', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'the entry is in the phone’s menu')
    const owner = await newPerson('Ivo Mela', 'owner')
    await signInWithTotp(page.request, owner)
    await page.goto(`/${owner.organizationSlug}`)
    const menu = await openUserMenu(page, 'Ivo Mela')
    await menu.getByRole('menuitem', { name: "Installa l'app" }).click()
    await expect(page).toHaveURL(/\/installa$/)
    await expect(page.getByRole('heading', { name: 'Feedway sul telefono' })).toBeVisible()
    await expect(
      page.getByText('Scegli «Aggiungi alla schermata Home», poi «Aggiungi».'),
    ).toBeVisible()
    expect((await axe(page)).violations).toEqual([])
  })
})
