import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { libraryFile } from './support/media.ts'
import { assignAccount, connectedAgency, newWorkspace } from './support/meta.ts'
import {
  addPerson,
  adminQuery,
  newPerson,
  ownAddress,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { settled } from './support/settled.ts'

// The client's page (plan 04 Task 6a, spec §14.7): head, tabs, Panoramica with the profiles and
// who works in it, «Togli dal cliente» and «Sostituisci profilo» for Owner and Admin. The
// selector that opens it (D-5, D-6) is in agency.spec.ts, with the context it keeps.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const clients = (page: Page) =>
  page.getByRole('table', { name: 'Clienti' }).or(page.getByRole('list', { name: 'Clienti' }))
/** The profiles of the Panoramica: a table on a computer, rows on a phone. */
const profiles = (page: Page) =>
  page.getByRole('table', { name: 'Profili' }).or(page.getByRole('list', { name: 'Profili' }))

async function fitsTheScreen(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

const accountId = async (org: string, name: string, platform: string) =>
  (
    await adminQuery<{ id: string }>(
      'select id from social_accounts where organization_id = $1 and name = $2 and platform = $3',
      [org, name, platform],
    )
  )[0]?.id ?? ''

/** An agency with its accounts imported and the client Forno Luce with its Page and Instagram. */
async function agencyWithClient(page: Page) {
  const owner = await newPerson('Olga Cliente', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  await assignAccount(page.request, org, client.id, await accountId(org, 'Forno Luce', 'facebook'))
  await assignAccount(page.request, org, client.id, await accountId(org, 'Forno Luce', 'instagram'))
  return { owner, org, client }
}

test('the client page: from Clienti, with its profiles, its tabs and the old address', async ({
  page,
}) => {
  const { org, client } = await agencyWithClient(page)
  await page.goto(`/${org}/spazi`)
  await clients(page).getByRole('link', { name: 'Forno Luce', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/${org}/spazi/${client.slug}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
  // the names of its profiles beside the name on a computer; «Nuovo post» is the shell's, which
  // writes for this client (D-89)
  const phone = (page.viewportSize()?.width ?? 1280) < 1024
  if (!phone) await expect(page.locator('[data-client-head]').getByText('@fornoluce')).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Nuovo post' })).toHaveCount(0)
  await expect(
    page.getByRole('link', { name: 'Nuovo post' }).locator('visible=true'),
  ).toHaveAttribute('href', new RegExp(`/spazi/${client.slug}/post/nuovo`))

  const tabs = page.getByRole('navigation', { name: 'Sezioni del cliente' })
  await expect(tabs.getByRole('link', { name: 'Panoramica' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // the posts are in «Calendario», which took the place of «Post» (plan 09 Task 3)
  await expect(tabs.getByRole('link', { name: 'Calendario', exact: true })).toHaveAttribute(
    'href',
    new RegExp(`/spazi/${client.slug}/calendario$`),
  )
  await expect(tabs.getByRole('link', { name: 'Libreria' })).toBeVisible()
  await expect(tabs.getByRole('link', { name: 'Post', exact: true })).toHaveCount(0)
  // the tabs never scroll up and down (prova 0.10.0, R-10)
  expect(await tabs.evaluate((n) => n.scrollHeight - n.clientHeight)).toBe(0)
  // on a phone the first three are tabs and the others are in «Altro ▾», named after the one
  // open (revisione 1.0, 27)
  if (phone) {
    await expect(tabs.getByRole('link')).toHaveCount(3)
    const more = tabs.locator('[data-client-tabs-more]')
    await expect(more).toHaveText('Altro')
    await more.click()
    await expect(page.getByRole('menuitem', { name: 'Persone' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Contenuti' })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await fitsTheScreen(page)

  // one row for the Page and its Instagram, named by its Instagram
  const list = profiles(page)
  await expect(list.getByText('@fornoluce', { exact: true })).toBeVisible()
  await expect(list.getByText('Instagram e Pagina')).toBeVisible()
  // its picture, so a lost one shows at a glance (D-102.7)
  await expect(list.locator('[data-profile-picture] [data-avatar]')).toHaveCount(1)
  // a profile that works says nothing: only a state to look at is written
  await expect(list.locator('[data-tone]')).toHaveCount(0)
  // a column the same for every profile is not drawn (revisione 1.0): no quota read yet, so no
  // «Pubblicati in 24 ore»; the last sync, one moment for all, is said once beside the title
  if (!phone) {
    await expect(list.getByRole('columnheader', { name: 'Pubblicati in 24 ore' })).toHaveCount(0)
    await expect(list.getByRole('columnheader', { name: 'Ultima sincronizzazione' })).toHaveCount(0)
    await expect(page.locator('[data-profiles-synced]')).toHaveText(/^sincronizzato /)
  }
  await expect(page.getByRole('heading', { level: 2, name: 'Chi ci lavora' })).toBeVisible()
  await fitsTheScreen(page)
  expect((await axe(page)).violations).toEqual([])

  // Persone is a tab of the same page; on a phone it is in «Altro», which then takes its name
  if (phone) {
    await tabs.locator('[data-client-tabs-more]').click()
    await page.getByRole('menuitem', { name: 'Persone' }).click()
    await expect(tabs.locator('[data-client-tabs-more]')).toHaveText('Persone')
    await expect(tabs.locator('[data-client-tabs-more]')).toHaveAttribute('aria-current', 'page')
    await fitsTheScreen(page)
  } else await tabs.getByRole('link', { name: 'Persone' }).click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/membri$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Forno Luce' })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])

  // «Clienti → Account» of before lands on the Panoramica
  await page.goto(`/${org}/spazi/${client.slug}/account`)
  await expect(page).toHaveURL(new RegExp(`/${org}/spazi/${client.slug}$`))
  await expect(profiles(page).getByText('@fornoluce', { exact: true })).toBeVisible()
})

test('«Ricollega» opens its connection in Integrazioni → Meta', async ({ page }) => {
  const { org, client } = await agencyWithClient(page)
  await adminQuery(`update account_connections set status = 'expired' where organization_id = $1`, [
    org,
  ])
  await page.goto(`/${org}/spazi/${client.slug}`)
  await expect(page.locator('[data-ready]')).toHaveCount(1)
  await profiles(page).getByRole('button', { name: 'Azioni per Forno Luce' }).click()
  await page.getByRole('menuitem', { name: 'Ricollega' }).click()
  await expect(page).toHaveURL(
    new RegExp(`/${org}/impostazioni/integrazioni/meta\\?(.+&)?account=[^&]+$`),
  )
  // the connection of the profile, in view and with the focus, with «Ricollega» on it
  const connection = page.getByRole('region', { name: 'Collegamenti' }).locator('[aria-current]')
  await expect(connection).toBeFocused()
  await expect(connection).toBeInViewport()
  await expect(connection.getByRole('button', { name: 'Ricollega' })).toBeVisible()
  // the pointer of the menu may rest on «Ricollega» after the scroll: no hover colours for axe
  await page.mouse.move(0, 0)
  expect((await axe(page)).violations).toEqual([])
})

test('«Togli dal cliente» sends the profile to «Sistemali»; «Sostituisci profilo» swaps it', async ({
  page,
}) => {
  const { org, client } = await agencyWithClient(page)
  await page.goto(`/${org}/spazi/${client.slug}`)
  await expect(page.locator('[data-ready]')).toHaveCount(1)

  // «Sostituisci profilo»: Bottega Verde, in no client, takes the place of Forno Luce
  await profiles(page).getByRole('button', { name: 'Azioni per Forno Luce' }).click()
  await page.getByRole('menuitem', { name: 'Sostituisci profilo' }).click()
  const picker = page.getByRole('dialog', { name: 'Sostituisci Forno Luce con…' })
  // with nothing chosen the button reads as off but answers: it says what is missing and leads
  // to the list
  const replace = picker.getByRole('button', { name: 'Sostituisci profilo' })
  await expect(replace).toBeDisabled()
  await replace.click({ force: true })
  await expect(picker.getByRole('alert')).toHaveText('Scegli un profilo.')
  await expect(picker.getByRole('radio').first()).toBeFocused()
  await picker.getByRole('radio', { name: /Bottega Verde/ }).check()
  await picker.getByRole('button', { name: 'Sostituisci profilo' }).click()
  await expect(picker).toHaveCount(0)
  await expect(page.getByText('Bottega Verde ha preso il posto di Forno Luce.')).toBeVisible()
  await expect(profiles(page).getByText('Bottega Verde', { exact: true }).first()).toBeVisible()
  await expect(profiles(page).getByText('@fornoluce', { exact: true })).toHaveCount(0)

  // «Togli dal cliente»: the account stays, and «Sistemali» counts it
  await profiles(page).getByRole('button', { name: 'Azioni per Bottega Verde' }).click()
  await page.getByRole('menuitem', { name: 'Togli dal cliente' }).click()
  const ask = page.getByRole('dialog', { name: 'Togliere Bottega Verde da Forno Luce?' })
  await expect(ask).toContainText('Sistemali')
  expect((await axe(page)).violations).toEqual([])
  await ask.getByRole('button', { name: 'Togli dal cliente' }).click()
  await expect(page.getByText('Questo cliente non ha ancora profili')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Aggiungi profilo' })).toBeVisible()

  await page.goto(`/${org}/spazi`)
  await page.getByRole('button', { name: 'Sistemali' }).click()
  const fix = page.getByRole('dialog', { name: 'Profili senza cliente' })
  await expect(fix.getByText('Bottega Verde', { exact: true }).first()).toBeVisible()
  await expect(fix.getByText('Forno Luce', { exact: true }).first()).toBeVisible()
})

test('«Togli dal cliente» says first how many posts to go out lose the profile, then takes them off', async ({
  page,
}) => {
  const { owner, org, client } = await agencyWithClient(page)
  const instagram = await accountId(org, 'Forno Luce', 'instagram')
  const [post] = await adminQuery<{ id: string }>(
    `insert into posts (id, organization_id, workspace_id, type, status, scheduled_at, options,
                        created_by, updated_by)
     select gen_random_uuid(), organization_id, id, 'photo', 'scheduled',
            now() + interval '2 days', '{"shareToFeed":true,"choices":[]}', $2, $2
     from workspaces where id = $1 returning id`,
    [client.id, owner.userId],
  )
  await adminQuery(
    `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status)
     select gen_random_uuid(), organization_id, workspace_id, id, $2, 'scheduled'
     from posts where id = $1`,
    [post?.id, instagram],
  )
  await page.goto(`/${org}/spazi/${client.slug}`)
  await expect(page.locator('[data-ready]')).toHaveCount(1)
  await profiles(page).getByRole('button', { name: 'Azioni per Forno Luce' }).click()
  await page.getByRole('menuitem', { name: 'Togli dal cliente' }).click()
  const ask = page.getByRole('dialog', { name: 'Togliere Forno Luce da Forno Luce?' })
  await expect(ask.getByRole('note')).toContainText(
    'Forno Luce ha un post in programma in questo cliente: non uscirà più su questo profilo.',
  )
  expect((await axe(page)).violations).toEqual([])
  await ask.getByRole('button', { name: 'Togli dal cliente' }).click()
  await expect(
    page.getByText('Un post in programma non esce più su questo profilo: lo trovi nel calendario.'),
  ).toBeVisible()
  const [after] = await adminQuery<{ status: string }>('select status from posts where id = $1', [
    post?.id,
  ])
  expect(after?.status).toBe('draft')
})

test('who is not Owner or Admin sees the profiles and the people, without the actions', async ({
  page,
  isMobile,
}) => {
  const { org, client } = await agencyWithClient(page)
  const viewer = await addPerson(org, 'Vera Vede', 'member', [
    { workspaceId: client.id, role: 'viewer' },
  ])
  await page.context().clearCookies()
  await signIn(page.request, viewer)
  await page.goto(`/${org}/spazi/${client.slug}`)
  await expect(profiles(page).getByText('@fornoluce', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Azioni per/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Aggiungi profilo' })).toHaveCount(0)
  const people = page.getByRole('list', { name: 'Chi ci lavora' })
  await expect(people.getByText('Vera Vede')).toBeVisible()
  expect((await axe(page)).violations).toEqual([])

  // on a phone Persone is in «Altro», after the first three tabs (Statistiche among them)
  const tabs = page.getByRole('navigation', { name: 'Sezioni del cliente' })
  if (isMobile) {
    await tabs.locator('[data-client-tabs-more]').click()
    await page.getByRole('menuitem', { name: 'Persone' }).click()
  } else await tabs.getByRole('link', { name: 'Persone' }).click()
  await expect(page.getByRole('list', { name: 'Persone del cliente' })).toContainText('Vera Vede')
  await expect(page.getByRole('combobox', { name: /Ruolo di/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Togli/ })).toHaveCount(0)

  // a client they do not see looks like one that does not exist
  const other = await adminQuery<{ slug: string }>(
    "insert into workspaces (id, organization_id, name, slug) select gen_random_uuid(), id, 'Riservato', 'riservato' from organizations where slug = $1 returning slug",
    [org],
  )
  await page.goto(`/${org}/spazi/${other[0]?.slug ?? ''}`)
  await expect(page.getByRole('alert')).toContainText('Questo cliente non esiste o non lo vedi.')
  const hidden = await page.getByRole('main').innerText()
  await page.goto(`/${org}/spazi/non-esiste`)
  await expect(page.getByRole('alert')).toContainText('Questo cliente non esiste o non lo vedi.')
  expect(await page.getByRole('main').innerText()).toBe(hidden)
})

test('in Panoramica a file that did not succeed is marked in red, with its word', async ({
  page,
}) => {
  const { owner, org, client } = await agencyWithClient(page)
  await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  await libraryFile(org, client.id, owner.userId, {
    kind: 'video',
    name: 'IMG_0233.mov',
    status: 'failed',
  })
  await page.goto(`/${org}/spazi/${client.slug}`)
  const recent = page.getByRole('list', { name: 'Ultimi file' })
  await expect(recent.getByRole('listitem')).toHaveCount(2)
  const failed = recent.getByRole('link', { name: 'IMG_0233.mov, Non riuscito' })
  await expect(failed).toBeVisible()
  await expect(failed.locator('[data-failed]')).toContainText('Non riuscito')
  expect((await axe(page)).violations).toEqual([])
})

test('«Ultimi file» follows by itself a file sent from the chat or a link (0.20.0, minor)', async ({
  page,
}) => {
  const { owner, org, client } = await agencyWithClient(page)
  await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  await page.goto(`/${org}/spazi/${client.slug}`)
  const recent = page.getByRole('list', { name: 'Ultimi file' })
  await expect(recent.getByRole('listitem')).toHaveCount(1)
  // a file in preparation is asked again every few seconds, without a reload
  const id = await libraryFile(org, client.id, owner.userId, {
    kind: 'image',
    name: 'dalla-chat.jpg',
    status: 'processing',
  })
  // the tab shown again reads the list
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(recent.getByRole('listitem')).toHaveCount(2)
  await expect(recent.getByRole('link', { name: /^dalla-chat\.jpg, / })).toBeVisible()
  await adminQuery(
    'update media set status = \'failed\', failure = \'{"code":"unreadable"}\' where id = $1',
    [id],
  )
  await expect(recent.getByRole('link', { name: 'dalla-chat.jpg, Non riuscito' })).toBeVisible({
    timeout: 15_000,
  })
})

test('an archived client: nothing planned, and no error from the agenda', async ({ page }) => {
  const { org, client } = await agencyWithClient(page)
  await adminQuery('update workspaces set archived_at = now() where id = $1', [client.id])
  await page.goto(`/${org}/spazi/${client.slug}`)
  await expect(page.locator('[data-ready]')).toHaveCount(1)
  await expect(page.getByText('Nessun post in programma')).toBeVisible()
  await expect(page.getByText('Non siamo riusciti a caricare i prossimi post.')).toHaveCount(0)
})

test('profiles that cannot be read: one row with «Riprova» at its end, nothing to add (D-98)', async ({
  page,
}) => {
  const { org, client } = await agencyWithClient(page)
  await page.route(/\/workspaces\/[^/]+\/profiles(\?|$)/, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  )
  await page.goto(`/${org}/spazi/${client.slug}`)
  const failed = page.locator('[data-load-failed]').filter({ hasText: 'profili del cliente' })
  await expect(failed).toHaveText(/Non siamo riusciti a caricare i profili del cliente\./)
  await expect(page.getByRole('button', { name: 'Aggiungi profilo' })).toHaveCount(0)
  // «Riprova» closes the row, wherever the text ends
  const row = await failed.boundingBox()
  const retry = await failed.getByRole('button', { name: 'Riprova' }).boundingBox()
  expect(row && retry && row.x + row.width - (retry.x + retry.width)).toBeLessThanOrEqual(20)
  expect((await axe(page)).violations).toEqual([])
})

// «Aggiungi» with nobody chosen reads as off but answers: it says what is missing and leads to
// the field (pre-1.0 review, aria-disabled instead of disabled)
test('Persone: «Aggiungi» with nobody chosen says what is missing', async ({ page }) => {
  const owner = await newPerson('Olga Persone', 'owner')
  await signInWithTotp(page.request, owner)
  const client = await newWorkspace(page.request, owner.organizationSlug, 'Forno Luce')
  await addPerson(owner.organizationSlug, 'Rino Membro', 'member')
  await page.goto(`/${owner.organizationSlug}/spazi/${client.slug}/membri`)
  await expect(page.locator('[data-ready]')).toHaveCount(1)
  const add = page.getByRole('button', { name: 'Aggiungi', exact: true })
  await expect(add).toBeDisabled()
  await add.click({ force: true })
  await expect(page.getByText('Scegli chi aggiungere.')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Persona' })).toBeFocused()
  expect((await axe(page)).violations).toEqual([])
})
