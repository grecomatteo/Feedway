import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { newWorkspace } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { settled } from './support/settled.ts'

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
  await settled(page)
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
  // dragging only where there is a mouse: never said on a touch screen (control 29/12)
  const touch = testInfo.project.name.startsWith('mobile')
  await expect(page.getByText('oppure trascinali qui')).toBeVisible({ visible: !touch })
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

test('«Chiedi file al cliente» from the library: a link the client opens, in the agency’s words (2.2.7, 2.2.8)', async ({
  page,
  browser,
}, testInfo) => {
  const owner = await newPerson('Olga Riva', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const [agency] = await adminQuery<{ name: string }>(
    'select name from organizations where id::text = $1 or slug = $1',
    [org],
  )
  await page.goto(`/${org}/spazi/${client.slug}/libreria`)
  await expect(page.locator('[data-ready]')).toBeVisible()
  await page.locator('[data-upload-menu]').click()
  await page.getByRole('menuitem', { name: 'Chiedi file al cliente' }).click()
  const dialog = page.getByRole('dialog', { name: 'Chiedi file a Forno Luce' })
  const field = dialog.getByLabel('Link per caricare i file')
  await expect(field).toHaveValue(new RegExp(`^${PUBLIC}/carica/[A-Za-z0-9_-]{43}$`))
  await expect(dialog).toContainText('Il link vale fino al')
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('chiedi-file.png') })
  const url = await field.inputValue()
  // numeric comes back as text
  const [stored] = await adminQuery<{ hours: string; connection: string | null }>(
    `select round(extract(epoch from expires_at - created_at) / 3600) as hours,
            connection_id as connection
       from upload_links where workspace_id = $1`,
    [client.id],
  )
  expect(stored).toEqual({ hours: '72', connection: null })

  // the client: no session, a phone; the page speaks of the agency, never of a chat
  const away = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const phone = await away.newPage()
  await phone.goto(url)
  await expect(phone.getByRole('heading', { level: 1, name: 'Carica foto e video' })).toBeVisible()
  await expect(phone.getByText(`${agency?.name ?? ''} ti chiede foto e video per`)).toBeVisible()
  await expect(phone.locator('body')).not.toContainText('chat')
  await expect(phone.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    `${agency?.name ?? ''} ti chiede dei file`,
  )
  await expect(phone.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow')
  await fitsTheScreen(phone)
  await axe(phone)
  await phone.screenshot({ path: testInfo.outputPath('carica-cliente.png'), fullPage: true })
  await phone.locator('input[type=file]').setInputFiles(PHOTO)
  await expect(phone.getByRole('listitem').filter({ hasText: 'frame.jpg' })).toContainText(
    'Caricato',
  )
  await away.close()

  // in the library the file says the client chose it, with the link of whoever asked (control 29/12)
  await page.reload()
  await page.getByRole('button', { name: 'Apri frame.jpg' }).first().click()
  const detail = page.getByRole('dialog', { name: 'frame.jpg' })
  await expect(detail).toContainText('dal cliente, con il link di Olga Riva')
  expect(
    await adminQuery<{ from_client_link: boolean | null }>(
      'select from_client_link from media where workspace_id = $1',
      [client.id],
    ),
  ).toEqual([{ from_client_link: true }])
})

test('a big file on the link: a piece lost on the way is sent again, from where it stopped (2.2.9)', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const { url } = await uploadLink(page)
  await page.context().clearCookies()
  await page.goto(url)
  // two pieces of 16 MiB at most
  const body = Buffer.alloc(20 * 1024 * 1024)
  ;(await readFile(PHOTO)).copy(body)
  const ranges: string[] = []
  let dropped = false
  await page.route('**/carica/*/file', async (route) => {
    const range = route.request().headers()['content-range'] ?? ''
    if (range.startsWith('bytes 16777216-') && !dropped) {
      dropped = true
      return route.abort('internetdisconnected')
    }
    ranges.push(range)
    await route.continue()
  })
  await page.locator('input[type=file]').setInputFiles({
    name: 'grande.jpg',
    mimeType: 'image/jpeg',
    buffer: body,
  })
  const row = page.getByRole('listitem').filter({ hasText: 'grande.jpg' })
  await expect(row.getByText('Caricato')).toBeVisible({ timeout: 60_000 })
  expect(dropped).toBe(true)
  // the first piece went once, the second twice (once lost)
  expect(ranges.filter((r) => r.startsWith('bytes 0-'))).toHaveLength(1)
  expect(ranges.filter((r) => r.startsWith('bytes 16777216-'))).toHaveLength(1)
})

test('a big file on the link: a piece the server cannot take yet (the old request still open, a slow line cut) waits and goes on (review 0.20.0)', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const { url } = await uploadLink(page)
  await page.context().clearCookies()
  await page.goto(url)
  const body = Buffer.alloc(20 * 1024 * 1024)
  ;(await readFile(PHOTO)).copy(body)
  const answered: string[] = []
  let busy = 0
  await page.route('**/carica/*/file', async (route) => {
    const range = route.request().headers()['content-range'] ?? ''
    // the second piece: first «un file alla volta» (the request lost on the way still held),
    // then the 408 of a piece that took too long, then it arrives
    if (range.startsWith('bytes 16777216-') && busy < 2) {
      busy += 1
      answered.push(busy === 1 ? '429' : '408')
      return route.fulfill(
        busy === 1
          ? {
              status: 429,
              headers: { 'retry-after': '2', 'content-type': 'application/json' },
              body: JSON.stringify({ code: 'RATE_LIMITED', message: 'Un file alla volta' }),
            }
          : { status: 408, body: '' },
      )
    }
    await route.continue()
  })
  await page.locator('input[type=file]').setInputFiles({
    name: 'grande.jpg',
    mimeType: 'image/jpeg',
    buffer: body,
  })
  const row = page.getByRole('listitem').filter({ hasText: 'grande.jpg' })
  await expect(row.getByText('Caricato')).toBeVisible({ timeout: 60_000 })
  expect(answered).toEqual(['429', '408'])
  await expect(row.getByText('Non caricato')).toHaveCount(0)
})
