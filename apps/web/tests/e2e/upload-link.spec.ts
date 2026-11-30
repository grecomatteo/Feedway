import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { newWorkspace } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'

// The upload link's page on the public entry (plan 10 Task M5, spec agenti e MCP §6.3): the
// person opens it from the chat, on the phone at 390 px too, picks photos and sees each one
// arrive; a link no longer open says so. Light and dark follow the system; axe on every page.

test.use({ baseURL: process.env.E2E_BASE_URL })

const PUBLIC = process.env.E2E_PUBLIC_URL ?? ''
const PHOTO = fileURLToPath(new URL('./fixtures/frame.jpg', import.meta.url))

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL || !PUBLIC, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

async function fitsTheScreen(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

/** A page link of the client, as `create_upload_link` makes it (only the token's hash kept). */
async function uploadLink(page: Page, expiresInMs = 30 * 60_000) {
  const owner = await newPerson('Olga Riva', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const token = randomBytes(32).toString('base64url')
  await adminQuery(
    `insert into upload_links (id, organization_id, workspace_id, created_by, client_name, kind,
                               token_hash, max_files, expires_at)
     values ($1, $2, $3, $4, 'Claude', 'page', $5, 20, $6)`,
    [
      randomUUID(),
      org,
      client.id,
      owner.userId,
      createHash('sha256').update(token, 'utf8').digest(),
      new Date(Date.now() + expiresInMs),
    ],
  )
  return { org, client, url: `${PUBLIC}/carica/${token}` }
}

test('from the phone the person picks a photo and sees it arrive', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { org, client, url } = await uploadLink(page)
  // the person who opens it has no session of the panel
  await page.context().clearCookies()
  await page.goto(url)
  await expect(page.getByRole('heading', { level: 1, name: 'Carica foto e video' })).toBeVisible()
  await expect(page.getByText('Forno Luce')).toBeVisible()
  await expect(page.getByText('Li hai chiesti da Claude')).toBeVisible()
  await expect(page.getByText('Scegli foto e video')).toBeVisible()
  await fitsTheScreen(page)
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('carica.png'), fullPage: true })

  await page.locator('input[type=file]').setInputFiles(PHOTO)
  const row = page.getByRole('listitem').filter({ hasText: 'frame.jpg' })
  await expect(row.getByText('Caricato')).toBeVisible()
  await expect(page.getByText('1 di 20')).toBeVisible()
  await fitsTheScreen(page)
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('carica-fatto.png'), fullPage: true })

  const rows = await adminQuery<{ status: string; original_name: string }>(
    'select status, original_name from media where organization_id = $1 and workspace_id = $2',
    [org, client.id],
  )
  expect(rows).toEqual([expect.objectContaining({ original_name: 'frame.jpg' })])
})

test('a file that is no photo is refused on the page, with its reason', async ({ page }) => {
  const { url } = await uploadLink(page)
  await page.context().clearCookies()
  await page.goto(url)
  await page.locator('input[type=file]').setInputFiles({
    name: 'documento.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('<html>non una foto</html>'),
  })
  const row = page.getByRole('listitem').filter({ hasText: 'documento.jpg' })
  await expect(row.getByText('Non caricato')).toBeVisible()
  await expect(row.getByText(/Si caricano solo foto e video/)).toBeVisible()
})

test('a link no longer open says so', async ({ page }, testInfo) => {
  const { url } = await uploadLink(page, -60_000)
  await page.context().clearCookies()
  const answer = await page.goto(url)
  expect(answer?.status()).toBe(404)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Questo link di caricamento non è più attivo' }),
  ).toBeVisible()
  await fitsTheScreen(page)
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('carica-scaduto.png'), fullPage: true })
})
