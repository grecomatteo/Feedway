import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { newWorkspace } from './support/meta.ts'
import {
  addPerson,
  adminQuery,
  newPerson,
  ownAddress,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { settled } from './support/settled.ts'

// The client's links in the panel (plan 10 Task 6, Scelta 2): «Condividi» in the client's
// calendar, the list, «Nuovo link» with its options, the address shown once to copy, «Revoca».
// The public page the link opens is the public host's (Task 5): here only that it opens, and
// that it closes with the revocation.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}

async function fitsTheScreen(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

async function ownerWithClient(page: Page) {
  const owner = await newPerson('Olga Link', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  return { owner, org, client }
}

/** «Condividi» is in the «⋯» of the calendar's bar (pre-1.0 review, 1) */
async function openShare(page: Page) {
  await page.locator('[data-calendar-more]').click()
  await page.getByRole('menuitem', { name: 'Condividi' }).click()
}

// the panel is a dialog of Nuxt UI: the attributes of the component do not reach it
const panel = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.locator('[data-share-body]') })

test('creates a link, copies it once, and revokes it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { org, client } = await ownerWithClient(page)
  await page.goto(`/${org}/spazi/${client.slug}/calendario`)

  await openShare(page)
  await expect(panel(page).getByText('Ancora nessun link')).toBeVisible()
  // «Chi ha il link vede il calendario…» once, also for a screen reader (2.3.9)
  await expect(page.getByText(/^Chi ha il link vede il calendario/)).toHaveCount(1)
  expect((await axe(page)).violations).toEqual([])

  await panel(page).getByRole('button', { name: 'Nuovo link' }).click()
  // the checks of the form before the server: a name, a password of 8, no end in the past
  await panel(page).getByRole('button', { name: 'Crea il link' }).click()
  await expect(panel(page).getByText('Dai al link un nome da 1 a 60 caratteri')).toBeVisible()
  await panel(page).getByLabel('Nome del link').fill('Per Marco')
  await panel(page).getByRole('switch', { name: 'Chiedi una password' }).click()
  await panel(page).getByLabel('Password', { exact: true }).fill('corta')
  await panel(page).getByRole('button', { name: 'Crea il link' }).click()
  await expect(panel(page).getByText('La password va da 8 a 128 caratteri')).toBeVisible()
  await panel(page).getByLabel('Password', { exact: true }).fill('forno-luce-2026')
  await panel(page).getByRole('switch', { name: 'Ha una scadenza' }).click()
  await panel(page).locator('[data-day-field]').click()
  // yesterday, from today's day in the month with the keyboard
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await panel(page).getByRole('button', { name: 'Crea il link' }).click()
  await expect(panel(page).getByText('La scadenza va da oggi in poi')).toBeVisible()
  await panel(page).getByRole('switch', { name: 'Ha una scadenza' }).click()
  expect((await axe(page)).violations).toEqual([])
  await panel(page).getByRole('button', { name: 'Crea il link' }).click()

  // the address once, to copy, on the public host
  await expect(panel(page).getByText('Il link è pronto')).toBeVisible()
  const field = panel(page).getByLabel('Link per il cliente')
  const url = await field.inputValue()
  expect(url).toMatch(new RegExp(`^${process.env.E2E_PUBLIC_URL ?? ''}/share/[0-9A-Za-z]{32}$`))
  await expect(panel(page).getByRole('link', { name: 'Apri come il cliente' })).toHaveAttribute(
    'href',
    url,
  )
  await panel(page).getByRole('button', { name: 'Copia' }).click()
  await expect(panel(page).getByText('Link copiato.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url)
  expect((await axe(page)).violations).toEqual([])
  // the address opens the public page, which asks for the password first
  const opened = await context.newPage()
  await opened.goto(url)
  await expect(opened.getByRole('heading', { name: 'Questo calendario è protetto' })).toBeVisible()
  await opened.close()
  await panel(page).getByRole('button', { name: 'Fatto' }).click()

  // the list: the token is not there any more, only the hash in the database
  const row = panel(page).locator('[data-share-link]').filter({ hasText: 'Per Marco' })
  await expect(row).toContainText('Con password')
  await expect(row).toContainText('Mai aperto')
  await expect(panel(page)).not.toContainText(url)
  await adminQuery(
    "update share_links set view_count = 3, last_viewed_at = now() where label = 'Per Marco'",
  )
  await page.keyboard.press('Escape')
  await openShare(page)
  await expect(row).toContainText("Aperto 3 volte, l'ultima oggi")

  // a change: the name only
  await row.getByRole('button', { name: 'Azioni per Per Marco' }).click()
  await page.getByRole('menuitem', { name: 'Modifica' }).click()
  await expect(panel(page).getByText('Il link ha già una password.')).toBeVisible()
  await panel(page).getByLabel('Nome del link').fill('Per Marco e Anna')
  await panel(page).getByRole('button', { name: 'Salva' }).click()
  const renamed = panel(page).locator('[data-share-link]').filter({ hasText: 'Per Marco e Anna' })
  await expect(renamed).toBeVisible()

  // revoke, with a confirmation
  await renamed.getByRole('button', { name: 'Azioni per Per Marco e Anna' }).click()
  await page.getByRole('menuitem', { name: 'Revoca' }).click()
  const confirm = page.getByRole('dialog', { name: 'Revocare «Per Marco e Anna»?' })
  // the sentence once, for the eyes and for a screen reader (2.3.9)
  await expect(confirm.getByText(/Questo link non è più attivo/)).toHaveCount(1)
  // while it closes the title keeps the link's name, never «Revocare «»?» (2.3.9)
  const titles: string[] = []
  await page.exposeFunction('noteTitle', (text: string) => titles.push(text))
  await confirm.evaluate((dialog) => {
    const heading = dialog.querySelector('h2')
    if (!heading) return
    new MutationObserver(() => {
      ;(window as unknown as { noteTitle: (t: string) => void }).noteTitle(heading.textContent)
    }).observe(heading, { characterData: true, childList: true, subtree: true })
  })
  await confirm.getByRole('button', { name: 'Revoca il link' }).click()
  await expect(confirm).toBeHidden()
  expect(titles.filter((t) => t.includes('«»'))).toEqual([])
  await expect(
    panel(page).getByRole('list', { name: 'Non più attivi' }).locator('[data-share-link]'),
  ).toHaveAttribute('data-state', 'revoked')
  // how long an ended link stays in the list (prova 0.20.0, punto 14)
  await expect(panel(page).locator('[data-share-kept]')).toHaveText(
    'Restano qui 30 giorni dopo la scadenza o la revoca, poi spariscono.',
  )
  const [stored] = await adminQuery<{ revoked: boolean }>(
    "select revoked_at is not null as revoked from share_links where label = 'Per Marco e Anna'",
  )
  expect(stored?.revoked).toBe(true)
  // the same address now says the link is no longer active
  const after = await context.newPage()
  const answer = await after.goto(url)
  expect(answer?.status()).toBe(404)
  await expect(after.getByRole('heading', { name: 'Questo link non è più attivo' })).toBeVisible()
  await after.close()
})

test('fits a phone of 390 and a computer of 1440', async ({ page }) => {
  const { org, client } = await ownerWithClient(page)
  const phone = (page.viewportSize()?.width ?? 1280) < 1024
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 })
  await page.goto(`/${org}/spazi/${client.slug}/calendario`)
  await openShare(page)
  await panel(page).getByRole('button', { name: 'Nuovo link' }).click()
  await expect(panel(page).getByLabel('Nome del link')).toBeVisible()
  const box = await panel(page).boundingBox()
  // a sheet from the bottom on a phone, a panel at the side on a computer
  if (phone) expect(box?.width).toBe(390)
  else expect(box?.x).toBeGreaterThan(900)
  await fitsTheScreen(page)
  expect((await axe(page)).violations).toEqual([])
})

test('an Editor does not see «Condividi»', async ({ page }) => {
  const { org, client } = await ownerWithClient(page)
  const editor = await addPerson(org, 'Elio Editor', 'member', [
    { workspaceId: client.id, role: 'editor' },
  ])
  await page.context().clearCookies()
  await signIn(page.request, editor)
  await page.goto(`/${org}/spazi/${client.slug}/calendario`)
  await expect(page.locator('[data-calendar-bar]').first()).toBeVisible()
  await page.locator('[data-calendar-more]').click()
  await expect(page.getByRole('menuitem', { name: 'Eliminati' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Condividi' })).toHaveCount(0)
})

test('without PUBLIC_URL the panel says so instead of offering a link', async ({ page }) => {
  const { org, client } = await ownerWithClient(page)
  await page.route('**/share-links', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const answer = await route.fetch()
    const body = (await answer.json()) as { items: unknown[] }
    await route.fulfill({ response: answer, json: { ...body, publicUrlConfigured: false } })
  })
  await page.goto(`/${org}/spazi/${client.slug}/calendario`)
  await openShare(page)
  await expect(panel(page).locator('[data-share-no-public-url]')).toContainText(
    "Manca l'indirizzo pubblico",
  )
  await expect(panel(page).getByRole('button', { name: 'Nuovo link' })).toHaveCount(0)
})
