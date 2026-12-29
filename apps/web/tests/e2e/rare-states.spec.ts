import { expect, test, type Page } from '@playwright/test'
import { newWorkspace } from './support/meta.ts'
import { addPerson, newPerson, ownAddress, signIn, signInWithTotp } from './support/people.ts'

// The rare states (D-12, second round): a read that failed or is still on its way never leaves a
// page empty, loading for ever or saying something false; «Riprova» reads again.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

const CLIENTS = /\/orgs\/[^/]+\/workspaces(\?|$)/
const ACTIVITY = /\/agenda\/clients(\?|$)/
const PROFILES = /\/workspaces\/[^/]+\/profiles(\?|$)/

/** Every answer of these addresses fails, until `back()`. */
async function failing(page: Page, ...urls: RegExp[]) {
  let broken = true
  for (const url of urls)
    await page.route(url, async (route) => {
      if (broken) await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      else await route.fallback()
    })
  return { back: () => (broken = false) }
}

/** An Owner with a client; the first page is one the server draws without the clients. */
async function agency(page: Page, name: string) {
  const owner = await newPerson(name, 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  return { org, client }
}

/** Opens a page inside the app, so its reads are the browser's: the server's cannot be made fail. */
async function openInside(page: Page, path: string) {
  await page.goto('/account/dispositivi')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await page.waitForFunction(() => '__vue_app__' in (document.querySelector('#__nuxt') ?? {}))
  await page.evaluate(async (to) => {
    const root = document.querySelector('#__nuxt') as unknown as {
      __vue_app__: { config: { globalProperties: { $router: { push(p: string): Promise<void> } } } }
    }
    await root.__vue_app__.config.globalProperties.$router.push(to)
  }, path)
}

/** How far the title is from the edges of the page around it. */
async function hasMargins(page: Page) {
  const box = await page.getByRole('heading', { level: 1 }).boundingBox()
  expect(box?.x).toBeGreaterThanOrEqual(16)
  expect(box?.y).toBeGreaterThanOrEqual(12)
}

test('the clients that cannot be read: every page that needs them says so and tries again', async ({
  page,
}) => {
  const { org, client } = await agency(page, 'Olga Senza Clienti')
  const reads = await failing(page, CLIENTS)
  const failed = page.locator('main [data-load-failed]')
  const pages = [
    `/${org}/spazi/${client.slug}`,
    `/${org}/spazi/${client.slug}/calendario`,
    `/${org}/spazi/${client.slug}/post/nuovo`,
    `/${org}/spazi/${client.slug}/post/in-blocco`,
    `/${org}/libreria`,
    `/${org}/piano`,
    `/${org}/post/nuovo`,
  ]
  for (const path of pages) {
    await openInside(page, path)
    await expect(failed, path).toHaveText(/Non siamo riusciti a caricare i clienti\./)
    await expect(page.locator('main [data-skeleton-row]'), path).toHaveCount(0)
    await hasMargins(page)
  }
  await openInside(page, `/${org}/spazi/${client.slug}/post/nuovo`)
  await expect(failed).toBeVisible()
  // the editor has no sidebar: there is a way out
  await expect(page.locator('main').getByRole('link', { name: 'Tutti i clienti' })).toBeVisible()
  reads.back()
  await failed.getByRole('button', { name: 'Riprova' }).click()
  await expect(page.getByRole('heading', { name: 'Dove', exact: true })).toBeVisible()
})

test('«Clienti» does not say there is nothing planned when it does not know', async ({ page }) => {
  const { org } = await agency(page, 'Olga Prossimi')
  const reads = await failing(page, ACTIVITY)
  await page.goto(`/${org}/spazi`)
  await expect(page.getByRole('link', { name: 'Forno Luce', exact: true })).toBeVisible()
  const failed = page.locator('main [data-load-failed]')
  await expect(failed).toContainText('Non siamo riusciti a caricare i prossimi post dei clienti.')
  await expect(page.getByText('Nessun post in programma')).toHaveCount(0)
  reads.back()
  await failed.getByRole('button', { name: 'Riprova' }).click()
  await expect(failed).toHaveCount(0)
})

test('a new post does not say the client has no profiles when they were not read', async ({
  page,
}) => {
  const { org, client } = await agency(page, 'Olga Profili')
  const reads = await failing(page, PROFILES)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const failed = page.locator('[data-destinations-failed]')
  await expect(failed).toContainText('Non siamo riusciti a caricare i profili del cliente.')
  const none = page.getByText('Questo cliente non ha ancora profili collegati.')
  await expect(none).toHaveCount(0)
  reads.back()
  await failed.getByRole('button', { name: 'Riprova' }).click()
  await expect(none).toBeVisible()
})

test('people, invites and integrations: no false zeros, and the failure is said', async ({
  page,
}) => {
  const { org } = await agency(page, 'Olga Conti')
  await failing(page, /\/members(\?|$)/, /\/invites(\?|$)/, /\/integrations\/telegram(\?|$)/)
  await page.goto(`/${org}/utenti`)
  await expect(page.locator('main [data-load-failed]')).toContainText('le persone dell’agenzia')
  await expect(page.locator('[data-segmented]')).not.toContainText('0')
  await page.goto(`/${org}/impostazioni/integrazioni`)
  await expect(page.locator('main [data-load-failed]')).toContainText('lo stato delle integrazioni')
})

test('a Viewer on «Nuovo post», and a client that does not exist: a page that says it', async ({
  page,
}) => {
  const { org, client } = await agency(page, 'Olga Ruoli')
  await page.goto(`/${org}/spazi/non-esiste/post/nuovo`)
  await expect(page.locator('[data-page-missing]')).toBeVisible()
  await hasMargins(page)

  const viewer = await addPerson(org, 'Vera Sola Lettura', 'member', [
    { workspaceId: client.id, role: 'viewer' },
  ])
  await page.context().clearCookies()
  await signIn(page.request, viewer)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await expect(page.locator('[data-page-missing]')).toContainText('Qui non puoi scrivere post')
  await expect(page.getByText('La bozza si salva da sola')).toHaveCount(0)
  await hasMargins(page)
  await page.getByRole('link', { name: 'Torna al calendario' }).click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario`))
})

test('a person without clients: «Piano» and «Libreria» say so, with no window to choose from', async ({
  page,
}) => {
  const { org } = await agency(page, 'Olga Vuota')
  const alone = await addPerson(org, 'Nino Nessuno', 'member')
  await page.context().clearCookies()
  await signIn(page.request, alone)
  await page.goto(`/${org}/piano`)
  await expect(page.locator('[data-plan-no-clients]')).toContainText('Nessun cliente per ora')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto(`/${org}/libreria`)
  await expect(page.locator('main [data-empty-state]')).toBeVisible()
})

test('the grid and the outcome do not say an account is missing when the profiles were not read', async ({
  page,
}) => {
  const { org, client } = await agency(page, 'Olga Griglia')
  const reads = await failing(page, PROFILES)
  await page.goto(`/${org}/spazi/${client.slug}/calendario?vista=griglia`)
  const grid = page.locator('[data-calendar-grid]')
  await expect(grid.locator('[data-load-failed]')).toContainText('i profili del cliente')
  await expect(page.locator('[data-grid-none]')).toHaveCount(0)
  reads.back()
  await grid.getByRole('button', { name: 'Riprova' }).click()
  await expect(page.locator('[data-grid-none]')).toContainText('Nessun profilo Instagram')
})

test('invites alone, and the side of «Oggi»: each failure in its place', async ({ page }) => {
  const { org } = await agency(page, 'Olga Inviti')
  const reads = await failing(page, /\/invites(\?|$)/, ACTIVITY, /\/agenda\/drafts(\?|$)/)
  await page.goto(`/${org}/utenti`)
  await page.getByRole('button', { name: /^Inviti/ }).click()
  await expect(page.locator('main [data-load-failed]')).toContainText('gli inviti')
  await expect(page.getByText('Nessun invito in attesa')).toHaveCount(0)
  await openInside(page, `/${org}`)
  const side = page.locator('[data-today-side-failed]')
  await expect(side).toContainText('Non siamo riusciti a caricare le bozze e i clienti recenti.')
  reads.back()
  await side.getByRole('button', { name: 'Riprova' }).click()
  await expect(side).toHaveCount(0)
})
