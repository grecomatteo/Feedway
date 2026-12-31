import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { libraryFile } from './support/media.ts'
import { assignAccount, connectedAgency, newWorkspace, send } from './support/meta.ts'
import {
  addPerson,
  adminQuery,
  newPerson,
  ownAddress,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { settled } from './support/settled.ts'

// «Pubblica subito» and the page of the outcome (plan 07 Task 9, Scelte 2 and 6; screens 11 and
// 13). The worker does not run in these tests: what it would write on the destinations is
// written here in the database, as the worker's own tests prove it writes it.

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

const accountId = async (org: string, platform: string) =>
  (
    await adminQuery<{ id: string }>(
      "select id from social_accounts where organization_id = $1 and name = 'Forno Luce' and platform = $2",
      [org, platform],
    )
  )[0]?.id ?? ''

/** An agency with Forno Luce, its Page and its Instagram (working), and a photo in its library. */
async function clientWithPhoto(page: Page) {
  const owner = await newPerson('Olga Esito', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const ig = await accountId(org, 'instagram')
  const fb = await accountId(org, 'facebook')
  await assignAccount(page.request, org, client.id, fb)
  await assignAccount(page.request, org, client.id, ig)
  await adminQuery("update social_accounts set health = 'ok' where organization_id = $1", [org])
  const photo = await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  return { owner, org, client, ig, fb, photo }
}

/** What the worker would write on a destination, and the post's state it computes. */
async function worker(
  postId: string,
  accountId: string,
  status: string,
  extra: { permalink?: string; code?: string } = {},
) {
  await adminQuery(
    `update post_targets set status = $3, generation = generation + 1, permalink = $4,
       last_error_code = $5, published_at = case when $3 in ('published', 'confirmed') then now() end
     where post_id = $1 and account_id = $2`,
    [postId, accountId, status, extra.permalink ?? null, extra.code ?? null],
  )
}
const postIs = (postId: string, status: string) =>
  adminQuery('update posts set status = $2 where id = $1', [postId, status])

async function publishedNow(
  page: Page,
  org: string,
  clientId: string,
  photo: string,
  accounts: string[],
) {
  const base = `/api/v1/orgs/${org}/workspaces/${clientId}/posts`
  const draft = (await send(page.request, 'POST', base, {
    type: 'photo',
    mediaIds: [photo],
    caption: { common: 'Focaccia appena sfornata' },
    destinations: accounts.map((accountId) => ({ accountId })),
  })) as { id: string; version: number }
  await send(page.request, 'POST', `${base}/${draft.id}/publish-now`, { version: draft.version })
  return draft.id
}

test('«Pubblica subito»: the question with the accounts, then the outcome; one fails, «Riprova», then out', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'the computer; the phone below')
  const { org, client, ig, fb } = await clientWithPhoto(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.getByRole('button', { name: 'Dalla libreria' }).click()
  const library = page.getByRole('dialog', { name: 'Scegli dalla libreria' })
  await library.getByRole('button', { name: 'pane.jpg' }).click()
  await library.getByRole('button', { name: /^Aggiungi/ }).click()
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Il pane del lunedì')
  await page.locator('[data-when-mode="now"]').click()
  await expect(page.locator('[data-when-mode="now"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-when]')).toHaveCount(0)
  const button = page.locator('[data-schedule]')
  await expect(button).toBeEnabled({ timeout: 15_000 })
  await expect(button).toHaveText(/Pubblica su 2 account/)
  await button.click()
  const dialog = page.getByRole('dialog', { name: 'Pubblicare adesso?' })
  await expect(dialog.locator('[data-publish-now-list] li')).toHaveCount(2)
  await expect(dialog).toContainText('Forno Luce')
  await expect(dialog).toContainText('Dopo non si può annullare')
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: `${shots}/11-pubblica-subito.png` })
  await dialog.locator('[data-publish-now-confirm]').click()

  // the page of the outcome, with the side bar (screen 13)
  await expect(page.locator('[data-outcome-title]')).toHaveText('Il pane del lunedì')
  await expect(page.locator('[data-outcome-state]')).toHaveText('In pubblicazione')
  await expect(page.locator('[data-outcome-row]')).toHaveCount(2)
  await expect(page.locator('[data-outcome-activity]')).toContainText("l'ha pubblicato subito")
  const postId = page.url().split('/').pop() ?? ''

  // the worker: out on Instagram, refused by Facebook
  await worker(postId, ig, 'published', { permalink: 'https://www.instagram.com/p/AbC123/' })
  await worker(postId, fb, 'failed', { code: 'media_rejected' })
  await postIs(postId, 'partial')
  await page.reload()
  await expect(page.locator('[data-outcome-state]')).toHaveText('1 non uscito')
  const igRow = page.locator(`[data-outcome-row="${ig}"]`)
  await expect(igRow).toContainText('Pubblicato')
  await expect(igRow.getByRole('link', { name: 'Apri su Instagram' })).toHaveAttribute(
    'href',
    'https://www.instagram.com/p/AbC123/',
  )
  const fbRow = page.locator(`[data-outcome-row="${fb}"]`)
  await expect(fbRow).toContainText('Non uscito')
  await expect(fbRow.locator('[data-outcome-reason]')).toContainText(
    'Facebook ha rifiutato un file',
  )
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: `${shots}/13-esito.png`, fullPage: true })

  await fbRow.locator('[data-outcome-retry]').click()
  await expect(fbRow).toContainText('In attesa')
  await expect(page.locator('[data-outcome-activity]')).toContainText('ha riprovato su Forno Luce')
  await worker(postId, fb, 'published', { permalink: 'https://www.facebook.com/1/posts/2' })
  await postIs(postId, 'published')
  await page.reload()
  await expect(page.locator('[data-outcome-state]')).toHaveText('Pubblicato')
  await expect(fbRow.getByRole('link', { name: 'Apri su Facebook' })).toBeVisible()

  // the client's list: the post out today, «Pubblicato»
  await page.goto(`/${org}/spazi/${client.slug}/post`)
  await expect(
    page.locator('[data-list-group="today"] [data-post]').getByText('Pubblicato', { exact: true }),
  ).toBeVisible()
})

test('«Pubblica subito» from a new post, then «Nuovo post» from its outcome: an empty editor', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'the sidebar of the computer')
  const { org, client } = await clientWithPhoto(page)
  const newPost = page.getByRole('link', { name: 'Nuovo post', exact: true })
  const caption = page.getByRole('textbox', { name: 'Testo comune' })
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.getByRole('button', { name: 'Dalla libreria' }).click()
  const library = page.getByRole('dialog', { name: 'Scegli dalla libreria' })
  await library.getByRole('button', { name: 'pane.jpg' }).click()
  await library.getByRole('button', { name: /^Aggiungi/ }).click()
  await caption.fill('La focaccia del martedì')
  // the draft is made and the address becomes its own: the same editor
  await expect(page).toHaveURL(/\/post\/(?!nuovo)[^/?]+$/)
  await page.locator('[data-when-mode="now"]').click()
  const button = page.locator('[data-schedule]')
  await expect(button).toBeEnabled({ timeout: 15_000 })
  await button.click()
  await page
    .getByRole('dialog', { name: 'Pubblicare adesso?' })
    .locator('[data-publish-now-confirm]')
    .click()
  await expect(page.locator('[data-outcome-title]')).toHaveText('La focaccia del martedì')
  // the outcome has the sidebar: «Nuovo post» leaves it for an empty editor
  await newPost.click()
  await expect(page.locator('[data-outcome-title]')).toHaveCount(0)
  await expect(caption).toHaveValue('')
  await expect(page).toHaveURL(new RegExp(`/post/nuovo`))
})

test('a post in pause: a Manager resumes it, a Publisher is told to ask', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'the computer; the phone below')
  const { org, client, ig, photo } = await clientWithPhoto(page)
  const postId = await publishedNow(page, org, client.id, photo, [ig])
  await worker(postId, ig, 'paused')
  await postIs(postId, 'paused')
  await page.goto(`/${org}/spazi/${client.slug}/post/${postId}`)
  await expect(page.locator('[data-outcome-state]')).toHaveText('In pausa')
  await expect(page.locator('[data-outcome-paused]')).toContainText('Chi l')
  await expect(page.locator('[data-outcome-resume]')).toBeVisible()
  expect((await axe(page)).violations).toEqual([])

  const publisher = await addPerson(org, 'Paolo Publisher', 'member', [
    { workspaceId: client.id, role: 'publisher' },
  ])
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? '' })
  const other = await context.newPage()
  await ownAddress(other)
  await signIn(other.request, publisher)
  await other.goto(`/${org}/spazi/${client.slug}/post/${postId}`)
  await expect(other.locator('[data-outcome-paused]')).toContainText('chiedi a un Manager')
  await expect(other.locator('[data-outcome-resume]')).toHaveCount(0)
  await context.close()

  // the time passed: «Riprendi» asks for a day and a time
  await adminQuery("update posts set scheduled_at = now() - interval '1 hour' where id = $1", [
    postId,
  ])
  await page.locator('[data-outcome-resume]').click()
  await expect(page.locator('[data-outcome-resume-when]')).toBeVisible()
  await expect(page.locator('[data-outcome-resume]')).toHaveAttribute('aria-disabled', 'true')
})

test('a post in preparation: «Modifica» opens the editor and saves it as a scheduled one (R13)', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'the same page on the phone')
  const { org, client, ig, fb, photo } = await clientWithPhoto(page)
  const base = `/api/v1/orgs/${org}/workspaces/${client.id}/posts`
  const ahead = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  const draft = (await send(page.request, 'POST', base, {
    type: 'photo',
    mediaIds: [photo],
    caption: { common: 'Il pane del lunedì' },
    destinations: [{ accountId: ig }, { accountId: fb }],
    when: { localDate: ahead, localTime: '18:00' },
  })) as { id: string; version: number }
  await send(page.request, 'POST', `${base}/${draft.id}/schedule`, { version: draft.version })
  // Facebook cancelled on the page of the outcome; the worker took Instagram 15 minutes before
  await send(page.request, 'POST', `${base}/${draft.id}/destinations/${fb}/cancel`)
  await worker(draft.id, ig, 'ready')
  await postIs(draft.id, 'publishing')
  await page.goto(`/${org}/spazi/${client.slug}/post/${draft.id}`)
  await expect(page.locator('[data-outcome-state]')).toHaveText('In pubblicazione')
  await page.locator('[data-outcome-edit]').click()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  const text = page.getByRole('textbox', { name: 'Testo comune' })
  await expect(text).toHaveValue('Il pane del lunedì')
  await text.fill('Il pane del lunedì, con il sesamo')
  await page.getByRole('button', { name: 'Salva modifiche' }).first().click()
  // the post stays on the page: a short confirmation says it is saved (D-120.6)
  await expect(page.locator('[data-toast]')).toContainText('Modifiche salvate')
  await expect
    .poll(
      async () =>
        (
          await adminQuery<{ caption: string; status: string }>(
            'select caption, status from posts where id = $1',
            [draft.id],
          )
        )[0],
    )
    .toEqual({ caption: 'Il pane del lunedì, con il sesamo', status: 'scheduled' })
  // the account cancelled stays out: saving does not schedule it again
  const targets = await adminQuery<{ account_id: string; status: string }>(
    'select account_id, status from post_targets where post_id = $1',
    [draft.id],
  )
  expect(targets.find((t) => t.account_id === ig)?.status).toBe('scheduled')
  expect(targets.find((t) => t.account_id === fb)?.status ?? 'cancelled').not.toBe('scheduled')

  // one destination being published: no «Modifica» any more
  await worker(draft.id, ig, 'publishing')
  await postIs(draft.id, 'publishing')
  await page.goto(`/${org}/spazi/${client.slug}/post/${draft.id}`)
  await expect(page.locator('[data-outcome-state]')).toHaveText('In pubblicazione')
  await expect(page.locator('[data-outcome-title]')).toBeVisible()
  await expect(page.locator('[data-outcome-edit]')).toHaveCount(0)
})

test('after «Pubblica subito», while the reel is prepared: «Modifica», and the new text is saved (E.3.2)', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'the same page on the phone')
  const { org, client, ig, photo } = await clientWithPhoto(page)
  const postId = await publishedNow(page, org, client.id, photo, [ig])
  // the worker is preparing it: the post's time has come, nothing is out yet
  await worker(postId, ig, 'preparing')
  await postIs(postId, 'publishing')
  await page.goto(`/${org}/spazi/${client.slug}/post/${postId}`)
  await expect(page.locator('[data-outcome-state]')).toHaveText('In pubblicazione')
  await page.locator('[data-outcome-edit]').click()
  const text = page.getByRole('textbox', { name: 'Testo comune' })
  await expect(text).toHaveValue('Focaccia appena sfornata')
  // its time has gone by, but the save sends it at once: no «Data già passata», no account
  // «Bloccato» (prova 0.21.0, 1)
  await expect(page.locator('[data-checks] [data-destination]').first()).toBeVisible()
  await expect(page.locator('[data-outcome="scheduled_in_past"]')).toHaveCount(0)
  await text.fill('Focaccia appena sfornata, con il rosmarino')
  await page.getByRole('button', { name: 'Salva modifiche' }).first().click()
  await expect(page.locator('[data-toast]')).toContainText('Modifiche salvate')
  await expect
    .poll(
      async () =>
        (
          await adminQuery<{ caption: string }>('select caption from posts where id = $1', [postId])
        )[0]?.caption,
    )
    .toBe('Focaccia appena sfornata, con il rosmarino')
})

test('on a phone, «Pubblica subito» opens the outcome from its top, not where the editor was', async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'the phone; the computer above')
  const { org, client } = await clientWithPhoto(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.locator('[data-add-file]').click()
  await page.getByRole('menuitem', { name: 'Dalla libreria' }).click()
  const library = page.getByRole('dialog', { name: 'Scegli dalla libreria' })
  await library.getByRole('button', { name: 'pane.jpg' }).click()
  await library.getByRole('button', { name: /^Aggiungi/ }).click()
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('La focaccia del giovedì')
  await page.locator('[data-when-mode="now"]').click()
  // «Quando» is down the page: the editor is scrolled to reach it
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  const button = page.locator('[data-schedule]')
  await expect(button).toBeEnabled({ timeout: 15_000 })
  await button.click()
  await page
    .getByRole('dialog', { name: 'Pubblicare adesso?' })
    .locator('[data-publish-now-confirm]')
    .click()
  await expect(page.locator('[data-outcome-title]')).toHaveText('La focaccia del giovedì')
  await expect(page.locator('[data-outcome-title]')).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test('on a phone: the outcome under the post, with the bar at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { org, client, ig, fb, photo } = await clientWithPhoto(page)
  const postId = await publishedNow(page, org, client.id, photo, [ig, fb])
  await worker(postId, ig, 'confirmed', { permalink: 'https://www.instagram.com/p/AbC123/' })
  await worker(postId, fb, 'failed', { code: 'too_late' })
  await postIs(postId, 'partial')
  await page.goto(`/${org}/spazi/${client.slug}/post/${postId}`)
  await expect(page.locator('[data-outcome-state]')).toHaveText('1 non uscito')
  await expect(page.locator(`[data-outcome-row="${fb}"] [data-outcome-reason]`)).toContainText(
    'troppo tempo',
  )
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(390)
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: `${shots}/13-esito-telefono.png`, fullPage: true })
})

test('profiles that cannot be read: the outcome keeps its states and never says an account is gone', async ({
  page,
}) => {
  const { org, client, ig, fb, photo } = await clientWithPhoto(page)
  const id = await publishedNow(page, org, client.id, photo, [ig, fb])
  let broken = true
  await page.route(/\/workspaces\/[^/]+\/profiles(\?|$)/, async (route) => {
    if (broken) await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    else await route.fallback()
  })
  await page.goto(`/${org}/spazi/${client.slug}/post/${id}`)
  const failed = page.locator('[data-outcome-profiles-failed]')
  await expect(failed).toContainText('Non siamo riusciti a caricare i profili del cliente.')
  await expect(page.locator('[data-outcome-row]')).toHaveCount(2)
  await expect(page.getByText('Account non più collegato')).toHaveCount(0)
  broken = false
  await failed.getByRole('button', { name: 'Riprova' }).click()
  await expect(failed).toHaveCount(0)
  await expect(page.locator(`[data-outcome-row="${fb}"]`)).toContainText('Forno Luce')
})

test('where people already look: «Oggi», the selector, «Clienti» and the library (Scelte 5 and 8)', async ({
  page,
  isMobile,
}) => {
  const { owner, org, client, ig, fb, photo } = await clientWithPhoto(page)
  // out on Instagram, refused by Facebook: «1 non uscito»
  const half = await publishedNow(page, org, client.id, photo, [ig, fb])
  await worker(half, ig, 'confirmed', { permalink: 'https://www.instagram.com/p/AbC123/' })
  await worker(half, fb, 'failed', { code: 'media_rejected' })
  await postIs(half, 'partial')
  // a second client with a post in pause: amber
  const bruna = await newWorkspace(page.request, org, 'Osteria Bruna')
  await assignAccount(page.request, org, bruna.id, ig)
  const brunaPhoto = await libraryFile(org, bruna.id, owner.userId, {
    kind: 'image',
    name: 'osteria.jpg',
  })
  const stopped = await publishedNow(page, org, bruna.id, brunaPhoto, [ig])
  await worker(stopped, ig, 'paused', { code: 'author_lost_permission' })
  await postIs(stopped, 'paused')

  // «Oggi»: the post not out first, in red, then the one in pause, in amber
  await page.goto(`/${org}`)
  const issues = page.locator('[data-today-issues]')
  await expect(issues.locator('[data-issue="post"]')).toHaveCount(2)
  const first = issues.locator('[data-issue="post"]').first()
  await expect(first).toContainText(/Foto (delle |dell’|del ).+ non uscita su Facebook/)
  await expect(first).toContainText('Forno Luce · un file non va bene per Facebook')
  await expect(first.locator('[data-tone="danger"]')).toHaveCount(1)
  const second = issues.locator('[data-issue="post"]').nth(1)
  await expect(second).toContainText('in pausa')
  await expect(second).toContainText('chi l’ha programmato non può più pubblicare')
  await expect(second.locator('[data-tone="warning"]')).toHaveCount(1)
  const row = page.locator(`[data-post="${half}"]`)
  await expect(row.getByText('1 non uscito').locator('visible=true')).toBeVisible()
  await expect(
    page.locator(`[data-post="${stopped}"]`).getByText('In pausa').locator('visible=true'),
  ).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  if (shots)
    await page.screenshot({
      path: `${shots}/02-oggi${isMobile ? '-telefono' : ''}.png`,
      fullPage: true,
    })
  await first.getByRole('link', { name: /^Apri il post/ }).click()
  await expect(page.locator('[data-outcome-state]')).toHaveText('1 non uscito')

  // the selector: a red dot on Forno Luce, an amber one on Osteria Bruna (screen 04, D-87.3)
  await page.goto(`/${org}/spazi`)
  await page
    .getByRole('button', { name: /^Contesto:/ })
    .locator('visible=true')
    .click()
  const list = page.getByRole('listbox', { name: 'Contesto' })
  await expect(
    list.getByRole('option', { name: /Forno Luce ?, un post non uscito$/ }),
  ).toBeVisible()
  await expect(list.locator('[data-problem="notOut"]')).toHaveCount(1)
  await expect(
    list.getByRole('option', { name: /Osteria Bruna ?, un post in pausa$/ }),
  ).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  if (shots)
    await page.screenshot({ path: `${shots}/04-selettore${isMobile ? '-telefono' : ''}.png` })
  await page.keyboard.press('Escape')

  // the client's overview says it too, without its own name (controllo generale, 29/12)
  await page.goto(`/${org}/spazi/${client.slug}`)
  const own = page.locator('[data-client-issues]')
  await expect(own.locator('[data-issue="post"]')).toHaveCount(1)
  await expect(own).toContainText(/Foto (delle |dell’|del ).+ non uscita su Facebook/)
  await expect(own.locator('[data-issue="post"]')).toContainText(
    /^[^·]*un file non va bene per Facebook/,
  )
  expect((await axe(page)).violations).toEqual([])
  await page.goto(`/${org}/spazi/${bruna.slug}`)
  await expect(page.locator('[data-client-issues]')).toContainText('in pausa')

  // «Clienti»: the column «Collegamento» (screen 14)
  await page.goto(`/${org}/spazi`)
  const fornoRow = page.getByRole('row', { name: /Forno Luce/ })
  await expect(fornoRow.getByText('1 post non uscito')).toBeVisible()
  await expect(fornoRow.locator('[data-tone="danger"]')).toHaveCount(1)
  await expect(
    page.getByRole('row', { name: /Osteria Bruna/ }).getByText('1 post in pausa'),
  ).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  if (shots)
    await page.screenshot({
      path: `${shots}/14-clienti${isMobile ? '-telefono' : ''}.png`,
      fullPage: true,
    })

  // the library: the photo of the post gone out says so (Scelta 5)
  await page.goto(`/${org}/spazi/${client.slug}/libreria`)
  await expect(page.locator('[data-used-in]').locator('visible=true').first()).toContainText(
    /^Pubblicato il \d+ \p{L}+/u,
  )
  if (shots)
    await page.screenshot({ path: `${shots}/19-libreria${isMobile ? '-telefono' : ''}.png` })
})

test('taken off Facebook after it came out: grey, its numbers stay, and «Pubblica di nuovo» asks first', async ({
  page,
}, testInfo) => {
  const { org, client, ig, fb, photo } = await clientWithPhoto(page)
  const postId = await publishedNow(page, org, client.id, photo, [ig, fb])
  await worker(postId, ig, 'confirmed', { permalink: 'https://www.instagram.com/p/AbC123/' })
  await worker(postId, fb, 'problem', { permalink: 'https://www.facebook.com/42_1' })
  await postIs(postId, 'problem')
  await adminQuery(
    `update post_targets set verification = '{"outcome":"problem","reason":"still_processing"}',
       external_post_id = '42_1', published_at = now() - interval '26 hours'
     where post_id = $1 and account_id = $2`,
    [postId, fb],
  )
  await adminQuery(
    `insert into post_stats (id, organization_id, social_account_id, external_media_id,
                             post_target_id, media_type, published_at, metrics, fetched_at)
     select gen_random_uuid(), organization_id, account_id, '42_1', id, 'image', published_at,
            '{"post_media_view":320,"post_total_media_view_unique":240,"reactions":18,"comments":4,"shares":2,"post_clicks":11}', now() - interval '6 hours'
     from post_targets where post_id = $1 and account_id = $2`,
    [postId, fb],
  )
  const path = `/${org}/spazi/${client.slug}/post/${postId}`
  const row = page.locator(`[data-outcome-row="${fb}"]`)
  const shot = (name: string) => `${shots ?? ''}/${name}-${testInfo.project.name}.png`
  if (shots) {
    await page.goto(path)
    await expect(row).toContainText('Con problema')
    await page.screenshot({ path: shot('tolto-prima'), fullPage: true })
  }

  // what the worker writes once the post is missing twice
  await worker(postId, fb, 'removed', { permalink: 'https://www.facebook.com/42_1' })
  await postIs(postId, 'published')
  await adminQuery(
    `update post_targets set removed_at = now(), published_at = now() - interval '26 hours'
     where post_id = $1 and account_id = $2`,
    [postId, fb],
  )
  await adminQuery(
    `insert into audit_log (id, organization_id, workspace_id, source, action, entity, entity_id, data)
     select gen_random_uuid(), organization_id, workspace_id, 'system', 'post.target_removed',
            'post', id, $2::jsonb from posts where id = $1`,
    [postId, JSON.stringify({ accountId: fb })],
  )
  await page.goto(path)
  await expect(page.locator('[data-outcome-state]')).toHaveText('Pubblicato')
  await expect(row).toContainText('Tolto da Facebook')
  await expect(row.locator('[data-outcome-reason]')).toContainText('non dice chi')
  await expect(row.getByRole('link')).toHaveCount(0)
  await expect(row.locator('[data-outcome-retry]')).toHaveCount(0)
  await expect(page.locator('[data-outcome-activity]')).toContainText(
    'Il post è stato tolto da Facebook',
  )
  await expect(page.locator('[data-insights-stopped]')).toContainText('Ferme a questa lettura')
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: shot('tolto-dopo'), fullPage: true })

  await row.locator('[data-outcome-republish]').click()
  const dialog = page.getByRole('dialog', { name: /^Pubblicare di nuovo su/ })
  await expect(dialog).toContainText('un post nuovo')
  // axe reads the colours once the window has faded in
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  )
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: shot('pubblica-di-nuovo') })
  await dialog.locator('[data-outcome-republish-confirm]').click()
  await expect(row).toContainText('In attesa')
  await expect(page.locator('[data-outcome-activity]')).toContainText(
    'ha chiesto di pubblicarlo di nuovo',
  )
  // the numbers of the old one are still there
  await expect(page.locator('[data-insights-stopped]')).toHaveCount(1)

  // off every account: it stays in the calendar, in grey
  await worker(postId, ig, 'removed')
  await worker(postId, fb, 'removed')
  await postIs(postId, 'removed')
  await page.goto(`/${org}/calendario`)
  await expect(
    page.getByRole('link', { name: /Focaccia appena sfornata.*Tolto/ }).first(),
  ).toBeVisible()
  if (shots) await page.screenshot({ path: shot('tolto-calendario') })
})
