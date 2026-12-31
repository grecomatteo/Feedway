import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { withScope } from '@app/infrastructure/testing'
import { runAccountAvatarJobs } from './support/jobs.ts'
import { openUserMenu } from './support/menu.ts'
import { assignAccount, connectedAgency } from './support/meta.ts'
import {
  E2E_PASSWORD,
  addPasskeyRow,
  addPerson,
  adminQuery,
  newPerson,
  ownAddress,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { settled } from './support/settled.ts'

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}

/** The list of «Clienti». */
const clientList = (page: Page) => page.getByRole('table', { name: 'Clienti' })

async function createWorkspace(page: Page, name: string) {
  await expect(page.locator('[data-ready]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Nuovo cliente' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuovo cliente' })
  await dialog.getByLabel('Nome').fill(name)
  await dialog.getByRole('button', { name: 'Crea cliente' }).click()
  await expect(clientList(page).getByRole('link', { name, exact: true })).toBeVisible()
}

async function workspaceId(org: string, name: string): Promise<string> {
  const [row] = await adminQuery<{ id: string }>(
    'select id from workspaces where organization_id = $1 and name = $2',
    [org, name],
  )
  if (!row) throw new Error(`no workspace ${name}`)
  return row.id
}

async function confirmWithPassword(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await dialog.getByLabel('Password').fill(E2E_PASSWORD)
  await dialog.getByRole('button', { name: 'Conferma' }).click()
}

/** An Owner with the second factor, an agency with clients A and B, a Publisher of A only. */
async function agencyWithPublisher(page: Page) {
  const owner = await newPerson('Olga Owner', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await page.goto(`/${org}/spazi`)
  await createWorkspace(page, 'Cliente A')
  await createWorkspace(page, 'Cliente B')
  const a = await workspaceId(org, 'Cliente A')
  const collab = await addPerson(org, 'Carla Collab', 'member', [
    { workspaceId: a, role: 'publisher' },
  ])
  return { owner, org, collab }
}

test('workspaces and invite: a publisher sees only their client and no users page', async ({
  page,
  browser,
  baseURL,
}) => {
  const { org, collab } = await agencyWithPublisher(page)

  await page.goto(`/${org}/utenti`)
  await page.getByRole('button', { name: 'Invita', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Invita una persona' })
  await dialog.getByLabel('Email').fill('nuova-persona@example.test')
  await dialog.getByText('Publisher', { exact: true }).click()
  await expect(dialog.getByRole('radio', { name: /^Publisher/ })).toBeChecked()
  await dialog.getByRole('button', { name: 'Aggiungi un cliente' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Cliente A' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog.getByText('Cliente A')).toBeVisible()
  await dialog.getByRole('button', { name: "Manda l'invito" }).click()
  await expect(page.getByRole('status')).toContainText(
    'Invito inviato a nuova-persona@example.test',
  )
  await page.getByRole('button', { name: /^Inviti/ }).click()
  const invite = page
    .getByRole('table', { name: 'Inviti in attesa' })
    .getByRole('row')
    .filter({ hasText: 'nuova-persona@example.test' })
  await expect(invite).toContainText('Publisher')
  await expect(invite).toContainText('Cliente A')

  const other = await browser.newContext({ baseURL: baseURL ?? '' })
  try {
    const p = await other.newPage()
    await ownAddress(p)
    await signIn(p.request, collab)
    await p.goto(`/${org}/spazi`)
    const list = clientList(p)
    await expect(list.getByText('Cliente A')).toBeVisible()
    await expect(list.getByText('Cliente B')).toHaveCount(0)
    await expect(p.getByRole('link', { name: 'Utenti' })).toHaveCount(0)
    await p.goto(`/${org}/utenti`)
    await expect(p.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible()
  } finally {
    await other.close()
  }
})

test('context switcher: hidden and unknown client slugs fall back the same way', async ({
  page,
  browser,
  baseURL,
}) => {
  const { org, collab } = await agencyWithPublisher(page)
  const other = await browser.newContext({ baseURL: baseURL ?? '' })
  try {
    const p = await other.newPage()
    await ownAddress(p)
    await signIn(p.request, collab)
    const [b] = await adminQuery<{ slug: string }>(
      "select slug from workspaces where organization_id = $1 and name = 'Cliente B'",
      [org],
    )
    const hidden = await p.goto(`/${org}/spazi?spazio=${b?.slug ?? ''}`)
    await expect(clientList(p)).toBeVisible()
    // the page drawn by the server, then run by the browser
    await expect(p.locator('[data-ready]')).toHaveCount(1)
    await expect(p.locator('main .skeleton')).toHaveCount(0)
    const hiddenHtml = await p.getByRole('main').innerHTML()
    const unknown = await p.goto(`/${org}/spazi?spazio=non-esiste`)
    await expect(clientList(p)).toBeVisible()
    // the page drawn by the server, then run by the browser
    await expect(p.locator('[data-ready]')).toHaveCount(1)
    await expect(p.locator('main .skeleton')).toHaveCount(0)
    const unknownHtml = await p.getByRole('main').innerHTML()
    expect(hidden?.status()).toBe(unknown?.status())
    expect(hiddenHtml).toBe(unknownHtml)
    await expect(p.getByRole('button', { name: 'Contesto' }).first()).toHaveText(/Tutti i clienti/)
  } finally {
    await other.close()
  }
})

test('context switcher: a profile, its link, and profiles that are not there', async ({
  page,
  browser,
  baseURL,
}) => {
  const { org } = await agencyWithPublisher(page)
  await connectedAgency(page.request, org)
  const a = await workspaceId(org, 'Cliente A')
  const accounts = await adminQuery<{ id: string; name: string; platform: string }>(
    'select id, name, platform from social_accounts where organization_id = $1',
    [org],
  )
  const id = (name: string, platform: string) =>
    accounts.find((x) => x.name === name && x.platform === platform)?.id ?? ''
  // Forno Luce's page and Instagram in A; Studio Rossi stays out of every client
  await assignAccount(page.request, org, a, id('Forno Luce', 'facebook'))
  await assignAccount(page.request, org, a, id('Forno Luce', 'instagram'))
  // a second profile: only then the menu lists the profiles under the client
  await assignAccount(page.request, org, a, id('Bottega Verde', 'facebook'))

  await page.goto(`/${org}/spazi`)
  const context = page.getByRole('button', { name: 'Contesto' }).first()
  await context.click()
  await page.getByRole('option', { name: 'Cliente A' }).click()
  // choosing a client opens its page (D-5)
  await expect(page).toHaveURL(new RegExp(`/${org}/spazi/cliente-a$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Cliente A' })).toBeVisible()
  await expect(context).toHaveText(/Cliente A/)
  await context.click()
  await page.getByRole('option', { name: 'Profilo Forno Luce' }).click()
  await expect(context).toHaveText(/Cliente A\s*Forno Luce/)
  expect(page.url()).toMatch(/\/spazi\/cliente-a\?profilo=/)

  // the menu keeps the context: the calendar of a later stage reads it from the address
  const nav = page
    .getByRole('navigation', { name: 'Navigazione principale' })
    .locator('visible=true')
  await nav.getByRole('link', { name: 'Oggi' }).click()
  await expect(page).toHaveURL(new RegExp(`/${org}\\?spazio=[^&]+&profilo=`))
  await expect(context).toHaveText(/Cliente A\s*Forno Luce/)
  await nav.getByRole('link', { name: 'Clienti' }).click()
  await expect(page).toHaveURL(/\/spazi\?spazio=[^&]+&profilo=/)
  await expect(context).toHaveText(/Cliente A\s*Forno Luce/)

  // the copied link opens the same context in another browser of the same person
  const link = page.url()
  const cookies = await page.context().cookies()
  const other = await browser.newContext({ baseURL: baseURL ?? '' })
  try {
    await other.addCookies(cookies)
    const p = await other.newPage()
    await ownAddress(p)
    await p.goto(link)
    await expect(p.getByRole('button', { name: 'Contesto' }).first()).toHaveText(
      /Cliente A\s*Forno Luce/,
    )
  } finally {
    await other.close()
  }

  // unknown, outside the client, or of another client: back to all clients, alike
  const slug = new URL(link).searchParams.get('spazio') ?? ''
  for (const profile of [randomUUID(), id('Studio Rossi', 'instagram')]) {
    await page.goto(`/${org}/spazi?spazio=${slug}&profilo=${profile}`)
    await expect(context).toHaveText(/Tutti i clienti/)
  }

  // «Tutti i clienti» from the client's page: back to the clients, and no profile listed (D-6)
  await page.goto(`/${org}/spazi/${slug}`)
  await expect(context).toHaveText(/Cliente A/)
  await context.click()
  await expect(page.getByRole('option', { name: 'Profilo Forno Luce' })).toBeVisible()
  await page.getByRole('option', { name: 'Tutti i clienti' }).click()
  await expect(page).toHaveURL(new RegExp(`/${org}/spazi$`))
  await expect(context).toHaveText(/Tutti i clienti/)
  await context.click()
  await expect(page.getByRole('option', { name: 'Cliente A' })).toBeVisible()
  await expect(page.getByRole('option', { name: /^Profilo / })).toHaveCount(0)
})

test("client selector: Feedway's copy of each client's photo, initials without it, nothing from Meta", async ({
  page,
}) => {
  // the panel never asks Meta's CDN for a picture (and its CSP would refuse it)
  const fromMeta: string[] = []
  await page.route(/fbcdn\.net|cdninstagram\.com/, (route) => {
    fromMeta.push(route.request().url())
    return route.abort()
  })
  const { org } = await agencyWithPublisher(page)
  await connectedAgency(page.request, org)
  const a = await workspaceId(org, 'Cliente A')
  const [ig] = await adminQuery<{ id: string }>(
    "select id from social_accounts where organization_id = $1 and name = 'Forno Luce' and platform = 'instagram'",
    [org],
  )
  const [fb] = await adminQuery<{ id: string }>(
    "select id from social_accounts where organization_id = $1 and name = 'Forno Luce' and platform = 'facebook'",
    [org],
  )
  await assignAccount(page.request, org, a, fb?.id ?? '')
  await assignAccount(page.request, org, a, ig?.id ?? '')
  // what the worker does after the import: the pictures copied from the fake Graph API
  await runAccountAvatarJobs(org)
  const photo = `/api/v1/orgs/${org}/accounts/${ig?.id ?? ''}/avatar/256?v=`

  await page.goto(`/${org}/spazi`)
  const context = page.getByRole('button', { name: 'Contesto' }).first()
  await context.click()
  // every client with its photo in the list, before it is chosen (D-14): the 64 px copy, as
  // the squares are 22 px
  const itemA = page.getByRole('option', { name: 'Cliente A' })
  await expect(itemA.locator(`img[src^="${photo.replace('/256?', '/64?')}"]`)).toBeVisible()
  await itemA.click()
  // the row shows the 64 px copy
  const img = context.locator(`img[src^="${photo.replace('/256?', '/64?')}"]`)
  await expect(img).toBeVisible()
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  // one profile only: the menu does not list it under the client
  await context.click()
  await expect(page.getByRole('option', { name: 'Profilo Forno Luce' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Cliente B' }).click()
  // no profile, no photo: the initials
  await expect(context).toContainText('CB')
  await expect(context.locator('img')).toHaveCount(0)

  // a picture that does not load: the initials again
  await page.route('**/accounts/*/avatar/**', (route) => route.fulfill({ status: 404 }))
  const refused = page.waitForResponse((r) => r.url().includes('/avatar/64'))
  await page.goto(`/${org}/spazi?spazio=cliente-a`)
  await refused
  await expect(context.locator('img')).toHaveCount(0)
  await expect(context).toContainText('CA')
  expect((await axe(page)).violations).toEqual([])
  expect(fromMeta).toEqual([])
})

test('a person in two agencies switches, and another agency address is not found', async ({
  page,
}) => {
  const owner = await newPerson('Olga Due', 'owner')
  // the slug is the id, as for every agency created by the panel
  const id = randomUUID()
  const [second] = await adminQuery<{ id: string }>(
    "insert into organizations (id, name, slug, status) values ($1::uuid, 'Agenzia Due', $1::text, 'active') returning id",
    [id],
  )
  await adminQuery(
    "insert into organization_members (organization_id, user_id, role, status) values ($1, $2, 'member', 'active')",
    [second?.id, owner.userId],
  )
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}`)
  await changeAgency(page, 'Olga Due', 'Agenzia Due')
  await expect(page).toHaveURL(new RegExp(`/${second?.id ?? ''}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Oggi' })).toBeVisible()

  const stranger = await newPerson('Sara Estranea', 'member')
  await page.context().clearCookies()
  await signIn(page.request, stranger)
  await page.goto(`/${owner.organizationSlug}/spazi`)
  await expect(page.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible()
})

async function ownerOfTwo(page: Page, secondStatus: 'active' | 'suspended') {
  const owner = await newPerson('Olga Sospesa', 'owner')
  const id = randomUUID()
  await adminQuery(
    "insert into organizations (id, name, slug, status) values ($1::uuid, 'Agenzia Ferma', $1::text, $2)",
    [id, secondStatus],
  )
  await adminQuery(
    "insert into organization_members (organization_id, user_id, role, status) values ($1, $2, 'member', 'active')",
    [id, owner.userId],
  )
  await signInWithTotp(page.request, owner)
  return { owner, second: id }
}

/** The agency changes from the person's menu, «Cambia agenzia» (D-81, screen 06). */
async function changeAgency(page: Page, person: string, agency: string) {
  const menu = await openUserMenu(page, person)
  await menu.getByRole('menuitem', { name: 'Cambia agenzia' }).click()
  await expect(page).toHaveURL(/\/agenzie$/)
  await page.getByRole('link', { name: new RegExp(`^${agency}`) }).click()
}

test('a suspended agency hides the menu, and one click leaves it', async ({ page, isMobile }) => {
  const { owner, second } = await ownerOfTwo(page, 'suspended')
  await page.goto(`/${second}`)
  await expect(page.getByRole('alert')).toHaveText(
    'Questa agenzia è sospesa: per ora non puoi lavorarci.',
  )
  await expect(page.getByRole('navigation', { name: 'Navigazione principale' })).toHaveCount(0)
  if (isMobile) {
    // no bar at the bottom: «Tu» stays at the top, with «Impostazioni» and «Esci»
    const menu = await openUserMenu(page, 'Tu ?, menu di')
    await expect(menu.getByRole('menuitem', { name: 'Impostazioni' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Esci' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }
  await expect(page.getByRole('link', { name: 'Clienti' })).toHaveCount(0)
  const [first] = await adminQuery<{ name: string }>(
    'select name from organizations where slug = $1',
    [owner.organizationSlug],
  )
  await changeAgency(page, 'Olga Sospesa', first?.name ?? '')
  await expect(page).toHaveURL(new RegExp(`/${owner.organizationSlug}$`))
  await expect(page.getByRole('link', { name: 'Clienti' }).first()).toBeVisible()
})

test('a suspension made while the page is open shows when the tab comes back', async ({ page }) => {
  const { second } = await ownerOfTwo(page, 'active')
  await page.goto(`/${second}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Oggi' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  // as the platform does it: only the system scope may change the status
  await withScope(process.env.E2E_DATABASE_URL ?? '', { kind: 'system' }, (c) =>
    c.query("update organizations set status = 'suspended', suspended_at = now() where id = $1", [
      second,
    ]),
  )
  // the tab comes back to the front: the panel asks again who the person is. The page listens
  // only once it runs in the browser, so under load the event is sent again until it shows.
  await expect(async () => {
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(page.getByRole('alert')).toHaveText(
      'Questa agenzia è sospesa: per ora non puoi lavorarci.',
      { timeout: 1000 },
    )
  }).toPass()
})

test('a role change asks for the confirmation and then runs', async ({ page }) => {
  const { org, collab } = await agencyWithPublisher(page)
  await page.goto(`/${org}/utenti`)
  await page.getByRole('button', { name: `Azioni per ${collab.name}` }).click()
  await page.getByRole('menuitem', { name: 'Rendi Admin' }).click()
  await confirmWithPassword(page)
  await expect(page.getByRole('status')).toContainText(`Ruolo di ${collab.name} cambiato`)
  const [row] = await adminQuery<{ role: string }>(
    'select role from organization_members where organization_id = $1 and user_id = $2',
    [org, collab.userId],
  )
  expect(row?.role).toBe('admin')
})

test('inviting an Admin asks for the confirmation first', async ({ page }) => {
  const owner = await newPerson('Olga Invita', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/utenti`)
  await page.getByRole('button', { name: 'Invita', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Invita una persona' })
  await dialog.getByLabel('Email').fill('nuovo-admin@example.test')
  await dialog.getByText('Admin', { exact: true }).click()
  await expect(dialog.getByRole('radio', { name: /^Admin/ })).toBeChecked()
  // an Admin works on every client: there are none to choose
  await expect(dialog.getByRole('button', { name: 'Aggiungi un cliente' })).toHaveCount(0)
  await dialog.getByRole('button', { name: "Manda l'invito" }).click()
  await confirmWithPassword(page)
  await expect(page.getByRole('status')).toContainText('Invito inviato a nuovo-admin@example.test')
  const [row] = await adminQuery<{ org_role: string }>(
    'select org_role from invites where organization_id = $1 and email = $2',
    [owner.organizationSlug, 'nuovo-admin@example.test'],
  )
  expect(row?.org_role).toBe('admin')
})

test('the owner passes ownership to an admin and becomes admin', async ({ page }) => {
  const owner = await newPerson('Olga Proprietaria', 'owner')
  const admin = await addPerson(owner.organizationSlug, 'Aldo Admin', 'admin')
  await addPasskeyRow(admin.userId)
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/utenti`)
  await page.getByRole('button', { name: `Azioni per ${owner.name}` }).click()
  await page.getByRole('menuitem', { name: "Cedi l'agenzia" }).click()
  const dialog = page.getByRole('dialog')
  // with nobody chosen the button reads as off but says what is missing (aria-disabled, not a
  // dead button)
  const pass = dialog.getByRole('button', { name: "Cedi l'agenzia" })
  await expect(pass).toBeDisabled()
  await pass.click({ force: true })
  await expect(dialog.getByText('Scegli a chi cederla.')).toBeVisible()
  await dialog.getByRole('radio', { name: admin.name }).check()
  await dialog.getByRole('button', { name: "Cedi l'agenzia" }).click()
  await confirmWithPassword(page)
  // the role changed, so both are signed out everywhere: the former owner signs in again
  await expect(page).toHaveURL(/\/accedi\?/)
  await expect(page.getByRole('status')).toContainText('Il tuo ruolo è cambiato')
  const roles = await adminQuery<{ user_id: string; role: string }>(
    'select user_id, role from organization_members where organization_id = $1',
    [owner.organizationSlug],
  )
  expect(roles.find((r) => r.user_id === owner.userId)?.role).toBe('admin')
  expect(roles.find((r) => r.user_id === admin.userId)?.role).toBe('owner')
  const sessions = await adminQuery<{ n: string }>(
    'select count(*) as n from sessions where user_id = any($1)',
    [[owner.userId, admin.userId]],
  )
  expect(sessions[0]?.n).toBe('0')
})

test('agency screens have no a11y violations', async ({ page }) => {
  const { org } = await agencyWithPublisher(page)
  for (const path of [
    '/agenzie',
    `/${org}`,
    `/${org}/utenti`,
    `/${org}/spazi`,
    `/${org}/impostazioni`,
    `/${org}/impostazioni/registro`,
  ]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('status')).toHaveCount(0)
    expect((await axe(page)).violations, path).toEqual([])
  }
  const [a] = await adminQuery<{ slug: string }>(
    "select slug from workspaces where organization_id = $1 and name = 'Cliente A'",
    [org],
  )
  await page.goto(`/${org}/spazi/${a?.slug ?? ''}/membri`)
  await expect(page.getByRole('list', { name: 'Persone del cliente' })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  // the log shows what just happened
  await page.goto(`/${org}/impostazioni/registro`)
  // one list with a band per day, the newest first
  const log = page.getByRole('table', { name: 'Registro attività' })
  await expect(log.locator('[data-audit-day]').first()).toContainText('Oggi')
  await expect(log).toContainText('ha creato un cliente')
})

test('the old addresses of the log and of the privacy page still lead there', async ({ page }) => {
  const { org } = await agencyWithPublisher(page)
  await page.goto(`/${org}/registro`)
  await expect(page).toHaveURL(new RegExp(`/${org}/impostazioni/registro$`))
  await expect(page.getByRole('table', { name: /^Registro attività/ }).first()).toBeVisible()
  await page.goto(`/${org}/privacy`)
  await expect(page).toHaveURL(/\/account\/privacy$/)
})

test('settings: the owner renames the agency and names the privacy controller', async ({
  page,
}) => {
  const owner = await newPerson('Olga Impostazioni', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/impostazioni`)
  await expect(page.getByText('Manca il titolare')).toBeVisible()
  await page.getByLabel("Nome dell'agenzia").fill('Studio Aurora')
  await page.getByLabel('Titolare del trattamento').fill('Studio Aurora S.r.l.')
  await page.getByLabel('Email per la privacy').fill('privacy@aurora.example')
  await page
    .locator('[data-settings-form="privacy"]')
    .getByRole('button', { name: 'Salva', exact: true })
    .click()
  await confirmWithPassword(page)
  await expect(page.getByRole('status')).toHaveText('Modifiche salvate.')
})

test('settings: «Una cartella per ogni post» is off, and saves as soon as it is switched', async ({
  page,
}) => {
  const owner = await newPerson('Olga Cartelle', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/impostazioni`)
  const toggle = page.getByRole('switch', { name: 'Una cartella per ogni post' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(toggle).toHaveAccessibleDescription(/Quando un post esce/)
  // a name being written above is not lost when the switch saves
  await page.getByLabel("Nome dell'agenzia").fill('Studio in corso')
  await toggle.click()
  await confirmWithPassword(page)
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(toggle).toBeEnabled()
  await expect(page.getByLabel("Nome dell'agenzia")).toHaveValue('Studio in corso')
  expect((await axe(page)).violations).toEqual([])
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Una cartella per ogni post' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
})

// each project runs in its theme, light or dark: together they check both versions of the logo
test('sidebar: the brand logo, not the name typed out, in the theme in use', async ({ page }) => {
  const owner = await newPerson('Olga Marchio', 'owner')
  await signInWithTotp(page.request, owner)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/${owner.organizationSlug}`)
  const sidebar = page.getByRole('complementary')
  const logo = sidebar.getByRole('img', { name: 'Feedway' })
  await expect(logo).toHaveCount(1)
  await expect(logo).toBeVisible()
  const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  await expect(logo).toHaveAttribute(
    'src',
    dark ? '/brand/feedway-horizontal-arancio.svg' : '/brand/feedway-horizontal-carbone.svg',
  )
  // the side bar's size (D-81): 30 high
  expect((await logo.boundingBox())?.width).toBe(104)
})
