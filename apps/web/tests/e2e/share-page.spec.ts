import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { libraryFile } from './support/media.ts'
import { newWorkspace, send } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { settled } from './support/settled.ts'

// The client's page on the public entry (plan 10 Task 5, spec §11.10, ADR 024): the month as a
// grid on a computer and a list of days on a phone, a post on its own page with its video, the
// password, a revoked link; light and dark follow the system; axe on every page.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(
    !baseURL || !process.env.E2E_DATABASE_URL || !process.env.E2E_PUBLIC_URL,
    'e2e server not available',
  )
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

/** The agency's day (Rome) `days` from today, at `time`, as an instant. */
function romeAt(days: number, time: string): Date {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
  const date = new Date(`${today}T${time}:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  // Rome is one or two hours ahead: one hour back is close enough for a day in the future
  return new Date(date.getTime() - 60 * 60 * 1000)
}

async function post(
  org: string,
  workspaceId: string,
  author: string,
  at: Date,
  input: { type: string; caption: string; status?: string; mediaIds: string[] },
) {
  const id = randomUUID()
  await adminQuery(
    `insert into posts (id, organization_id, workspace_id, type, caption, status, scheduled_at,
                        options, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, '{"shareToFeed":true,"choices":[]}', $8, $8)`,
    [id, org, workspaceId, input.type, input.caption, input.status ?? 'scheduled', at, author],
  )
  for (const [position, mediaId] of input.mediaIds.entries())
    await adminQuery(
      `insert into post_media (organization_id, workspace_id, post_id, position, media_id)
       values ($1, $2, $3, $4, $5)`,
      [org, workspaceId, id, position, mediaId],
    )
  return id
}

async function sharedClient(page: Page, opts: { password?: string } = {}) {
  const owner = await newPerson('Olga Riva', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const photo = await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  const clip = await libraryFile(org, client.id, owner.userId, { kind: 'video', name: 'forno.mov' })
  const reel = await post(org, client.id, owner.userId, romeAt(2, '18:30'), {
    type: 'reel',
    caption: 'Il forno acceso alle quattro del mattino. #pane',
    mediaIds: [clip],
  })
  await post(org, client.id, owner.userId, romeAt(1, '08:00'), {
    type: 'photo',
    caption: 'La prima infornata',
    mediaIds: [photo],
  })
  await post(org, client.id, owner.userId, romeAt(3, '12:00'), {
    type: 'photo',
    caption: 'Bozza da non mostrare',
    status: 'draft',
    mediaIds: [],
  })
  const link = (await send(
    page.request,
    'POST',
    `/api/v1/orgs/${org}/workspaces/${client.id}/share-links`,
    { label: 'Per Marco', ...(opts.password ? { password: opts.password } : {}) },
  )) as { id: string; url: string }
  return { org, client, reel, link }
}

test('the client sees its calendar and a post, and nothing of the panel', async ({
  page,
  isMobile,
}, testInfo) => {
  const { reel, link } = await sharedClient(page)
  // the client has no session of the panel
  await page.context().clearCookies()
  await page.goto(link.url)
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
  await expect(page.getByRole('banner').getByText('Gestito da')).toBeVisible({ visible: !isMobile })
  await expect(page.getByText('Bozza da non mostrare')).toHaveCount(0)
  await expect(page.getByText('Per Marco')).toHaveCount(0)
  // on a phone printing is not offered
  await expect(page.getByRole('button', { name: 'Stampa o salva PDF' })).toBeVisible({
    visible: !isMobile,
  })
  if (isMobile) {
    await expect(page.locator('.grid').first()).toBeHidden()
    await expect(page.locator('.days').first()).toBeVisible()
    await expect(page.getByText('La prima infornata')).toBeVisible()
  } else {
    await expect(page.locator('.grid').first()).toBeVisible()
    await expect(page.locator('.days').first()).toBeHidden()
  }
  // the thumbnails load under the link's token
  const thumb = page.locator('img[src*="/f/"]:visible').first()
  await expect(thumb).toBeVisible()
  // the picture may still be loading when it shows
  await expect
    .poll(() => thumb.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0)))
    .toBeGreaterThan(0)
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('calendario.png'), fullPage: true })

  await page.locator(`a[href$="/post/${reel}"]:visible`).first().click()
  await expect(page.getByRole('heading', { level: 1, name: /^Reel · / })).toBeVisible()
  await expect(page.getByText('Il forno acceso alle quattro del mattino. #pane')).toBeVisible()
  const video = page.locator('video')
  await expect(video).toBeVisible()
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('post.png'), fullPage: true })
  await page.getByRole('link', { name: /Calendario di Forno Luce/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
})

test('a password opens the calendar; a wrong one says so', async ({ page }, testInfo) => {
  const { link } = await sharedClient(page, { password: 'pane caldo del forno' })
  await page.context().clearCookies()
  await page.goto(link.url)
  await expect(page.getByRole('heading', { name: 'Questo calendario è protetto' })).toBeVisible()
  await expect(page.getByText('Forno Luce')).toHaveCount(0)
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('password.png'), fullPage: true })
  await page.getByLabel('Password').fill('pane freddo di ieri')
  await page.getByRole('button', { name: 'Apri il calendario' }).click()
  await expect(page.getByRole('alert')).toHaveText('La password non è giusta.')
  await axe(page)
  await page.getByLabel('Password').fill('pane caldo del forno')
  await page.getByRole('button', { name: 'Apri il calendario' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
  // the cookie stays: a reload does not ask again
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
})

test('a revoked link says it is no longer active', async ({ page }, testInfo) => {
  const { org, client, link } = await sharedClient(page)
  const r = await page.request.fetch(
    `/api/v1/orgs/${org}/workspaces/${client.id}/share-links/${link.id}`,
    {
      method: 'DELETE',
      headers: { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' },
    },
  )
  expect(r.status()).toBe(200)
  await page.context().clearCookies()
  const answer = await page.goto(link.url)
  expect(answer?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Questo link non è più attivo' })).toBeVisible()
  await axe(page)
  await page.screenshot({ path: testInfo.outputPath('non-attivo.png'), fullPage: true })
})
