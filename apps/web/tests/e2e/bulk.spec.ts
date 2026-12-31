import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { runBulkImportJobs, runMediaProcessJobs } from './support/jobs.ts'
import { assignAccount, connectedAgency, newWorkspace, send } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { expectTime } from './support/time-field.ts'
import { settled } from './support/settled.ts'

// «In blocco» (spec §11.6, plan 09 Task 10, P5): five files become five rows, two of them a
// carousel, the account for all, the days from the client's usual times; «Programma» makes the
// posts and the summary says each outcome, with «Annulla» for 2 minutes.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const shots = process.env.E2E_SCREENSHOTS
/** A picture for the review, only when asked (E2E_SCREENSHOTS), named after the project. */
const shot = (page: Page, name: string) =>
  shots
    ? page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png` })
    : Promise.resolve()
const frame = readFileSync(new URL('./fixtures/frame.jpg', import.meta.url))
/** Five photos with contents of their own, so none is taken for another already sent. */
const photos = Array.from({ length: 5 }, (_, i) => ({
  name: `pane-${String(i + 1)}.jpg`,
  mimeType: 'image/jpeg',
  buffer: Buffer.concat([frame, Buffer.from(`pane ${String(i + 1)}`)]),
}))

/** An Owner of an agency with Forno Luce, its Instagram working, and a usual time every day. */
async function bakery(page: Page) {
  const owner = await newPerson('Olga Blocco', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const accounts = await adminQuery<{ id: string; platform: string }>(
    "select id, platform from social_accounts where organization_id = $1 and name = 'Forno Luce'",
    [org],
  )
  for (const a of accounts) await assignAccount(page.request, org, client.id, a.id)
  await adminQuery("update social_accounts set health = 'ok' where organization_id = $1", [org])
  await send(page.request, 'PUT', `/api/v1/orgs/${org}/workspaces/${client.id}/time-slots`, {
    slots: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, localTime: '12:30' })),
  })
  const orgId = (
    await adminQuery<{ id: string }>('select id from organizations where slug = $1', [org])
  )[0]?.id
  return { org, orgId: orgId ?? '', client }
}

test('five files: a carousel of two, the account for all, the usual times, «Programma» and «Annulla»', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const { org, orgId, client } = await bakery(page)
  // from «Nuovo post», before the first file
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.locator('[data-bulk-entry]').click()
  await expect(page).toHaveURL(/\/post\/in-blocco$/)
  await expect(page.getByRole('heading', { level: 1, name: 'In blocco' })).toBeVisible()
  await expect(page.locator('[data-bulk-drop]')).toBeVisible()
  expect((await axe(page)).violations).toEqual([])

  await page.locator('[data-bulk-input]').setInputFiles(photos)
  const rows = page.locator('[data-bulk-row]')
  await expect(rows).toHaveCount(5)
  // the files on their way keep «Programma» back, and say why
  await expect(page.locator('[data-bulk-schedule]')).toHaveAttribute('aria-disabled', 'true')
  await expect
    .poll(
      async () =>
        (
          await adminQuery<{ n: string }>(
            "select count(*) as n from media where workspace_id = $1 and status in ('processing', 'ready')",
            [client.id],
          )
        )[0]?.n,
      { timeout: 30_000 },
    )
    .toBe('5')
  await runMediaProcessJobs()
  await expect(page.locator('[data-bulk-row][data-problem="sending"]')).toHaveCount(0, {
    timeout: 20_000,
  })

  // the 4th and the 5th, one carousel
  await rows.nth(3).locator('[data-bulk-choose]').click()
  await rows.nth(4).locator('[data-bulk-choose]').click()
  await page.locator('[data-bulk-merge]').click()
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(3).locator('[data-bulk-type]')).toContainText('Carosello')

  // the Instagram for every row, a text on the first
  await page.locator('[data-bulk-account-all]').click()
  await page
    .getByRole('menuitem', { name: /Instagram/ })
    .first()
    .click()
  await expect(page.locator('[data-bulk-row][data-problem]')).toHaveCount(0)
  await rows.nth(0).locator('[data-bulk-caption]').fill('Il pane di segale è tornato')

  // the days from the usual times, in order
  await page.locator('[data-bulk-distribute]').click()
  await expect(page.locator('[data-bulk-undated]')).toHaveCount(0)
  await expectTime(rows.nth(0).locator('[data-bulk-time]'), '12:30')
  expect((await axe(page)).violations).toEqual([])

  await page.locator('[data-bulk-schedule]').click()
  await expect(page.locator('[data-bulk-summary]')).toBeVisible()
  await runBulkImportJobs(orgId)
  const summary = page.locator('[data-bulk-summary][data-status="done"]')
  await expect(summary).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[data-bulk-line]')).toContainText('programmati')
  // three of the four rows went without a text: said, they go out as they are
  await expect(page.locator('[data-bulk-line]')).toContainText('3 senza testo')
  await expect(page.locator('[data-bulk-undo]')).toBeVisible()
  // the summary takes the table's place
  await expect(rows).toHaveCount(0)
  await shot(page, 'riepilogo')
  await expect(page.locator('[data-bulk-outcome="todo"]')).toHaveCount(0)
  expect(
    await adminQuery('select id from posts where workspace_id = $1', [client.id]),
  ).toHaveLength(4)

  await page.locator('[data-bulk-undo]').click()
  await expect(page.locator('[data-bulk-summary][data-status="undone"]')).toBeVisible()
  await expect(page.locator('[data-bulk-line]')).toContainText('Tolti 4 post')
  expect(
    await adminQuery('select id from posts where workspace_id = $1', [client.id]),
  ).toHaveLength(0)
  expect((await axe(page)).violations).toEqual([])

  // the table comes back, for another «Programma»
  await page.locator('[data-bulk-again]').click()
  await expect(rows).toHaveCount(4)
})

test('a sheet from the template: its rows in the table with their files, accounts and days', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const { org, client } = await bakery(page)
  // the Page cannot be used now: the row that names it says so, never drops it in silence
  await adminQuery(
    "update social_accounts set health = 'error' where organization_id = $1 and platform = 'facebook'",
    [org],
  )
  await page.goto(`/${org}/spazi/${client.slug}/post/in-blocco`)
  // the count beside the title, on a computer
  if ((page.viewportSize()?.width ?? 1440) >= 1024)
    await expect(page.getByText(/^nessun post · fino a \d+ per volta$/)).toBeVisible()
  await page.locator('[data-bulk-sheet]').click()
  const dialog = page.getByRole('dialog', { name: 'Da un foglio' })
  await expect(dialog).toBeVisible()
  // the separator of a cell with more accounts or files is said, not taken for a plural
  await expect(dialog).toContainText('si separano con |.')
  // the template, as the browser saves it: in Excel's format and as CSV (Matteo, 29/11)
  const [workbook] = await Promise.all([
    page.waitForEvent('download'),
    dialog.locator('[data-sheet-template="xlsx"]').click(),
  ])
  expect(workbook.suggestedFilename()).toBe('modello-in-blocco.xlsx')
  expect(
    readFileSync(await workbook.path())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.locator('[data-sheet-template="csv"]').click(),
  ])
  expect(download.suggestedFilename()).toBe('modello-in-blocco.csv')
  const template = readFileSync(await download.path(), 'utf8')
  expect(template.startsWith('﻿data;ora;testo;account;file')).toBe(true)
  // plain new lines, as the sheet programs write them on every system (test of 0.19.0)
  expect(template).not.toContain('\r')

  // the template filled in, with a row whose account is not the client's
  const sheet = `${template.trimEnd()}\n04/12/2026;9:00;Cornetti;@altro;cornetto.jpg;;\n`
  await dialog.locator('[data-sheet-input]').setInputFiles({
    name: 'dicembre.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(sheet),
  })
  await expect(dialog.locator('[data-sheet-read]')).toContainText('2 righe pronte')
  await expect(dialog.locator('[data-sheet-problems]')).toContainText(
    "Riga 4: l'account «@altro» non è del cliente",
  )
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'foglio-letto')
  const files = ['pane.jpg', 'focaccia-1.jpg', 'focaccia-2.jpg'].map((name, i) => ({
    name,
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([frame, Buffer.from(`foglio ${String(i)}`)]),
  }))
  await dialog.locator('[data-sheet-files-input]').setInputFiles(files)
  await expect(dialog).toContainText('3 di 3 trovati')
  await shot(page, 'foglio-file-trovati')
  await dialog.locator('[data-sheet-add]').click()
  await expect(dialog).toHaveCount(0)

  const rows = page.locator('[data-bulk-row]')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).locator('[data-bulk-caption]')).toHaveValue(
    'Il pane di segale è tornato',
  )
  await expectTime(rows.nth(0).locator('[data-bulk-time]'), '12:30')
  await expect(rows.nth(1).locator('[data-bulk-type]')).toContainText('Carosello')
  await expect(rows.nth(1).locator('[data-bulk-account]')).toContainText('2 account')
  await expect(rows.nth(1).locator('[data-bulk-platform-texts]')).toContainText('Instagram')
  await expect(rows.nth(0).locator('[data-bulk-accounts-off]')).toHaveCount(0)
  await expect(rows.nth(1).locator('[data-bulk-accounts-off]')).toHaveText(
    '1 account del foglio non si può usare ora: la riga va sugli altri',
  )
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'foglio-righe-nella-tabella')
})

test('the tools stay on one line, the time keeps out of «⋯» and the day reads whole (control 29/12)', async ({
  page,
}) => {
  const { org, client } = await bakery(page)
  const phone = (page.viewportSize()?.width ?? 1280) < 1024
  // a computer as Matteo's: the content stops at 1200, however wide the screen
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/${org}/spazi/${client.slug}/post/in-blocco`)
  await page.locator('[data-bulk-input]').setInputFiles(photos.slice(0, 2))
  const row = page.locator('[data-bulk-row]').first()
  await expect(row).toBeVisible()
  const box = async (selector: string) => {
    const b = await page.locator(selector).first().boundingBox()
    if (!b) throw new Error(`${selector} not on the page`)
    return b
  }
  // a wide system font, as on many Linux machines: the tools must not count on a narrow one
  await page.addStyleTag({ content: "[data-bulk-tools] { font-family: 'DejaVu Sans' }" })
  if (!phone) {
    // «Aggiungi file» on the line of «Unisci in un carosello», not alone below it
    expect((await box('[data-bulk-more]')).y).toBe((await box('[data-bulk-merge]')).y)
    // also with the longer labels for chosen rows, whatever the machine's font: the row tools
    // wrap among themselves, «Aggiungi file» stays up
    await page.locator('[data-bulk-choose-all]').click()
    await expect(page.locator('[data-bulk-distribute]')).toContainText('le scelte')
    expect((await box('[data-bulk-more]')).y).toBe((await box('[data-bulk-merge]')).y)
    await page.locator('[data-bulk-choose-all]').click()
  }
  // the time field ends before the row's «⋯» begins
  const time = await box('[data-bulk-row] [data-time-field]')
  const menu = await box('[data-bulk-row] [data-bulk-menu]')
  if (!phone) {
    expect(time.x + time.width).toBeLessThanOrEqual(menu.x)
    // the head says «Ora» above the time field, not beside it
    const head = await page.getByText('Ora', { exact: true }).first().boundingBox()
    expect(Math.abs((head?.x ?? 0) - time.x)).toBeLessThanOrEqual(2)
  }
  // «Scegli il giorno» whole, not «Sceg…»
  const cut = await row
    .locator('[data-day-field]')
    .evaluate((b) =>
      Array.from(b.querySelectorAll('span')).some((s) => s.scrollWidth > s.clientWidth + 1),
    )
  expect(cut).toBe(false)
})

test('no row with a day: «Salva 2 bozze», and the summary says the drafts were saved (control 29/12)', async ({
  page,
}) => {
  const { org, orgId, client } = await bakery(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/in-blocco`)
  await page.locator('[data-bulk-input]').setInputFiles(photos.slice(0, 2))
  await expect(page.locator('[data-bulk-row]')).toHaveCount(2)
  await page.locator('[data-bulk-account-all]').click()
  await page
    .getByRole('menuitem', { name: /Instagram/ })
    .first()
    .click()
  await expect
    .poll(
      async () =>
        (
          await adminQuery<{ n: string }>(
            "select count(*) as n from media where workspace_id = $1 and status in ('processing', 'ready')",
            [client.id],
          )
        )[0]?.n,
      { timeout: 30_000 },
    )
    .toBe('2')
  await runMediaProcessJobs()
  const button = page.locator('[data-bulk-schedule]')
  await expect(button).toHaveText('Salva 2 bozze')
  await expect(button).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 })
  await button.click()
  // the import exists only once the summary shows: before that the job finds nothing to do
  await expect(page.locator('[data-bulk-summary]')).toBeVisible()
  await runBulkImportJobs(orgId)
  await expect(page.locator('[data-bulk-summary][data-status="done"]')).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[data-bulk-line]')).toHaveText(/^2 bozze salvate/)
  await expect(page.locator('[data-bulk-line]')).not.toContainText('da sistemare')
  // the drafts asked for open, nothing is to fix
  await expect(
    page.locator('[data-bulk-summary]').getByRole('link', { name: 'Sistema' }),
  ).toHaveCount(0)
})
