import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { libraryFile } from './support/media.ts'
import { newWorkspace, send } from './support/meta.ts'
import {
  addPerson,
  adminQuery,
  newPerson,
  ownAddress,
  signIn,
  signInWithTotp,
} from './support/people.ts'

// «Stampa o salva PDF» (plan 10 Task 7, spec §11.10, §11.12): the link, the client's calendar
// from the panel and the editorial plan become a PDF of A4 landscape pages, one a month. The
// PDF is made by Chromium from the print style sheet, as the browser's «Salva come PDF» does;
// what is printed never has the note nor «In ritardo». An Editor gets a 404 for the print.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(
    !baseURL || !process.env.E2E_DATABASE_URL || !process.env.E2E_PUBLIC_URL,
    'e2e server not available',
  )
  await ownAddress(page)
})

const NOTE = 'Nota interna da non stampare'

/** The agency's day (Rome) as `YYYY-MM-DD`, `days` from today. */
function romeDay(days = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** That day at `time` in Rome, near enough as an instant (one hour back). */
const romeAt = (days: number, time: string) =>
  new Date(new Date(`${romeDay(days)}T${time}:00Z`).getTime() - 60 * 60 * 1000)

/** The first day of the month `n` months after the agency's current one. */
function monthAhead(n: number): string {
  const [y, m] = romeDay().split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1 + n, 1)).toISOString().slice(0, 7)
}

async function post(
  org: string,
  workspaceId: string,
  author: string,
  at: Date,
  input: { type: string; caption: string; mediaIds: string[]; cover?: string },
) {
  const id = randomUUID()
  await adminQuery(
    `insert into posts (id, organization_id, workspace_id, type, caption, status, scheduled_at,
                        options, created_by, updated_by)
     values ($1, $2, $3, $4, $5, 'scheduled', $6, '{"shareToFeed":true,"choices":[]}', $7, $7)`,
    [id, org, workspaceId, input.type, input.caption, at, author],
  )
  for (const [position, mediaId] of input.mediaIds.entries())
    await adminQuery(
      `insert into post_media (organization_id, workspace_id, post_id, position, media_id,
                               cover_media_id)
       values ($1, $2, $3, $4, $5, $6)`,
      [org, workspaceId, id, position, mediaId, position === 0 ? (input.cover ?? null) : null],
    )
  return id
}

async function planItem(org: string, workspaceId: string, author: string, day: string) {
  await adminQuery(
    `insert into plan_items (id, organization_id, workspace_id, local_date, local_time, type,
                             title, note, created_by, updated_by)
     values ($1, $2, $3, $4, '10:00', 'carousel', $5, $6, $7, $7)`,
    [randomUUID(), org, workspaceId, day, `Carosello del ${day}`, NOTE, author],
  )
}

/** An agency with a client, posts this month and in two months, the plan, and a link. */
async function printedClient(page: Page) {
  const owner = await newPerson('Olga Riva', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const photo = await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  const clip = await libraryFile(org, client.id, owner.userId, { kind: 'video', name: 'forno.mov' })
  const cover = await libraryFile(org, client.id, owner.userId, {
    kind: 'image',
    name: 'copertina.jpg',
  })
  await post(org, client.id, owner.userId, romeAt(1, '08:00'), {
    type: 'photo',
    caption: 'La prima infornata',
    mediaIds: [photo],
  })
  await post(org, client.id, owner.userId, romeAt(2, '18:30'), {
    type: 'reel',
    caption: 'Il forno acceso alle quattro',
    mediaIds: [clip],
    cover,
  })
  // a busy day: more cards than a day holds on paper
  for (const time of ['10:00', '12:00', '15:00'])
    await post(org, client.id, owner.userId, romeAt(4, time), {
      type: 'photo',
      caption: 'Giornata piena',
      mediaIds: [photo],
    })
  // a post two months ahead: three months, three pages
  await post(org, client.id, owner.userId, new Date(`${monthAhead(2)}-10T10:00:00Z`), {
    type: 'photo',
    caption: 'Più avanti',
    mediaIds: [photo],
  })
  // the plan: one today (maybe already late: the print never says so), one in this month or the next
  await planItem(org, client.id, owner.userId, romeDay(0))
  await planItem(org, client.id, owner.userId, romeDay(3))
  return { owner, org, client, cover }
}

/** The PDF of the page as the browser's «Salva come PDF» makes it; its pages and their size. */
async function pdfOf(page: Page) {
  await page.emulateMedia({ media: 'print' })
  // every picture loaded, as the print waits for them
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('.sheets img')].every(
      (img) => img.complete && img.naturalWidth > 0,
    ),
  )
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString(
    'latin1',
  )
  const pages = pdf.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0
  const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [
    Math.round(Number(m[1])),
    Math.round(Number(m[2])),
  ])
  // no week falls off the page: every table ends inside its sheet
  const overflow = await page.$$eval('.sheet', (sheets) =>
    sheets.map((sheet) => {
      const table = sheet.querySelector('table')
      return (table?.getBoundingClientRect().bottom ?? 0) - sheet.getBoundingClientRect().bottom
    }),
  )
  for (const px of overflow) expect(px).toBeLessThanOrEqual(0)
  // what the paper shows: the sheets, and nothing hidden from the print
  const text = await page.locator('.sheets').innerText()
  await page.emulateMedia({ media: 'screen' })
  return { pages, boxes, text }
}

const A4_LANDSCAPE = [842, 595]

function expectPaper(pdf: Awaited<ReturnType<typeof pdfOf>>, months: number) {
  expect(pdf.pages).toBe(months)
  expect(pdf.boxes.length).toBeGreaterThan(0)
  for (const box of pdf.boxes) expect(box).toEqual(A4_LANDSCAPE)
  expect(pdf.text).not.toContain(NOTE)
  expect(pdf.text).not.toContain('In ritardo')
}

const shots = process.env.PRINT_SHOTS
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
}

test('the link prints one A4 landscape page a month, from today on', async ({ page }) => {
  const { org, client, cover } = await printedClient(page)
  const link = (await send(
    page.request,
    'POST',
    `/api/v1/orgs/${org}/workspaces/${client.id}/share-links`,
    { label: 'Per Marco' },
  )) as { url: string }
  await page.context().clearCookies()
  await page.goto(link.url)
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
  // the paper is not on the screen
  await expect(page.locator('.sheets')).toBeHidden()
  const pdf = await pdfOf(page)
  expectPaper(pdf, 3)
  expect(pdf.text).toContain('08:00')
  // the reel's picture is the photo chosen as its cover
  await expect(page.locator(`.sheets img[src$="/f/${cover}.jpg"]`)).toHaveCount(1)
  await page.emulateMedia({ media: 'print' })
  await shot(page, 'link-stampa')
})

test('the client’s calendar prints from «Condividi», with the options chosen', async ({
  page,
  isMobile,
}) => {
  const { org, client } = await printedClient(page)
  await page.goto(`/${org}/spazi/${client.slug}/calendario`)
  // «Condividi» is in the «⋯» of the calendar's bar (pre-1.0 review, 1)
  await page.locator('[data-calendar-more]').click()
  await page.getByRole('menuitem', { name: 'Condividi' }).click()
  const panel = page.getByRole('dialog').filter({ has: page.locator('[data-share-body]') })
  await panel.getByRole('button', { name: 'Stampa o salva PDF' }).click()
  await expect(panel.locator('[data-share-print-form]')).toBeVisible()
  await shot(page, `pannello-stampa-${isMobile ? 'telefono' : 'computer'}`)
  await panel.getByRole('switch', { name: 'I contenuti in preparazione' }).click()
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    panel.getByRole('link', { name: 'Apri la stampa' }).click(),
  ])
  await tab.waitForLoadState()
  expect(new URL(tab.url()).pathname).toBe(`/stampa/${org}/${client.slug}`)
  expect(new URL(tab.url()).searchParams.get('preparazione')).toBe('0')
  await expect(tab.getByRole('heading', { level: 1 })).toContainText('Forno Luce')
  // the pictures come from the panel's own routes
  await expect(tab.locator('.sheets img[src*="/file/thumbnail"]').first()).toBeVisible()
  await shot(tab, `stampa-cliente-${isMobile ? 'telefono' : 'computer'}`)
  const pdf = await pdfOf(tab)
  expectPaper(pdf, 3)
  expect(pdf.text).not.toContain('Carosello del')
})

test('the editorial plan prints the month shown and the next ones, full cards, no note', async ({
  page,
  isMobile,
}) => {
  const { org, client } = await printedClient(page)
  await page.goto(`/${org}/piano?spazio=${client.slug}`)
  const print = page.locator('[data-plan-print]')
  await expect(print).toHaveAttribute(
    'href',
    `/stampa/${org}/${client.slug}/piano?da=${monthAhead(0)}`,
  )
  await shot(page, `piano-${isMobile ? 'telefono' : 'computer'}`)
  const [tab] = await Promise.all([page.context().waitForEvent('page'), print.click()])
  await tab.waitForLoadState()
  await expect(tab.locator('.pcard.full').first()).toBeVisible()
  await shot(tab, `stampa-piano-${isMobile ? 'telefono' : 'computer'}`)
  const pdf = await pdfOf(tab)
  // the plan has contents this month and maybe the next (3 days on): one page each
  expectPaper(pdf, new Set([romeDay(0).slice(0, 7), romeDay(3).slice(0, 7)]).size)
  expect(pdf.text).toContain(`Carosello del ${romeDay(0)}`)
})

test('an Editor of the client gets a 404 for the print of its calendar', async ({ page }) => {
  const { org, client } = await printedClient(page)
  const editor = await addPerson(org, 'Elio Editor', 'member', [
    { workspaceId: client.id, role: 'editor' },
  ])
  await page.context().clearCookies()
  await signIn(page.request, editor)
  const answer = await page.request.get(`/stampa/${org}/${client.slug}`)
  expect(answer.status()).toBe(404)
  expect(await answer.text()).not.toContain('Forno Luce')
  // the plan's print is for who sees the plan: an Editor does
  expect((await page.request.get(`/stampa/${org}/${client.slug}/piano`)).status()).toBe(200)
})

test('the print sets its own policy: no script but its own', async ({ page }) => {
  const { org, client } = await printedClient(page)
  const answer = await page.request.get(`/stampa/${org}/${client.slug}`)
  expect(answer.status()).toBe(200)
  const csp = answer.headers()['content-security-policy'] ?? ''
  expect(csp).toContain("script-src 'sha256-")
  expect(csp).not.toContain('unsafe-inline')
  expect(answer.headers()['cache-control']).toContain('no-store')
})
