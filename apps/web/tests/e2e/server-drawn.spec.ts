import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { connectedAgency, newWorkspace } from './support/meta.ts'
import { adminQuery, newPerson, signInWithTotp } from './support/people.ts'

// «Oggi» and «Calendario» drawn by the server with their days (plan 11 Task 7): the page arrives
// with the posts in it, the browser takes it over as it is (no mismatch, no second read of the
// same days), and only then reads what is its own.

// a browser in the agency's zone, as the people of an Italian agency: the server draws its days
test.use({ baseURL: process.env.E2E_BASE_URL, timezoneId: 'Europe/Rome' })

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
})

/** A client of the agency whose Instagram has a post two hours from now. */
async function clientWithPost(
  page: Page,
  org: string,
  connectionId: string,
  name: string,
  caption: string,
) {
  const client = await newWorkspace(page.request, org, name)
  const accountId = randomUUID()
  await adminQuery(
    `insert into social_accounts (id, organization_id, platform, external_id, name, username,
                                  connection_id, health, last_synced_at)
     values ($1, $2, 'instagram', $3, $4, null, $5, 'ok', now())`,
    [accountId, org, String(Math.floor(Math.random() * 1e15)), name, connectionId],
  )
  await adminQuery(
    'insert into workspace_accounts (organization_id, workspace_id, account_id) values ($1, $2, $3)',
    [org, client.id, accountId],
  )
  const res = await page.request.post(`/api/v1/orgs/${org}/workspaces/${client.id}/posts`, {
    headers: { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' },
    data: {
      type: 'photo',
      caption: { common: caption },
      mediaIds: [],
      destinations: [{ accountId }],
    },
  })
  expect(res.status()).toBe(200)
  const { id } = (await res.json()) as { id: string }
  // in place of «Programma»: two hours from now, today in Rome unless the test runs near midnight
  await adminQuery(
    "update posts set status = 'scheduled', scheduled_by = created_by, scheduled_at = now() + interval '2 hours' where id = $1",
    [id],
  )
  await adminQuery("update post_targets set status = 'scheduled' where post_id = $1", [id])
  return { slug: client.slug, postId: id }
}

/** An Owner with two clients, each with a post two hours from now. */
async function agencyWithPost(page: Page, name: string) {
  const owner = await newPerson(name, 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const { connectionId } = await connectedAgency(page.request, org, { importAccounts: false })
  const forno = await clientWithPost(
    page,
    org,
    connectionId,
    'Forno Disegnato',
    'Il pane disegnato dal server',
  )
  const osteria = await clientWithPost(
    page,
    org,
    connectionId,
    'Osteria Altrove',
    'Il pranzo di un altro cliente',
  )
  return { org, postId: forno.postId, forno: forno.slug, osteria: osteria.slug }
}

/** Opens the page and gives what the browser complained about and the reads it made itself. */
async function open(page: Page, path: string) {
  const complaints: string[] = []
  page.on('console', (m) => {
    if (/hydrat/i.test(m.text())) complaints.push(m.text())
  })
  const reads: string[] = []
  page.on('request', (r) => {
    const { pathname } = new URL(r.url())
    if (pathname.startsWith('/api/')) reads.push(pathname)
  })
  await page.goto(path)
  await expect(page.locator('[data-ready]')).toHaveCount(1)
  // the browser has taken the page over: its own reads (the bell, the setup) are done
  await page.waitForLoadState('networkidle')
  return { complaints, reads }
}

test('«Oggi» arrives with its posts and the browser keeps them', async ({ page }) => {
  const { org } = await agencyWithPost(page, 'Sara Server')
  const html = await (await page.request.get(`/${org}`)).text()
  expect(html).toContain('Il pane disegnato dal server')
  expect(html).toContain('Forno Disegnato')

  const { complaints, reads } = await open(page, `/${org}`)
  await expect(page.locator('[data-today-out]')).toContainText('Il pane disegnato dal server')
  expect(complaints).toEqual([])
  for (const drawn of ['/agenda', '/agenda/drafts', '/agenda/clients', '/workspaces'])
    expect(reads, drawn).not.toContain(`/api/v1/orgs/${org}${drawn}`)
})

test("«Oggi» of one client: the server reads that client's days", async ({ page }) => {
  const { org, forno } = await agencyWithPost(page, 'Clara Contesto')
  const html = await (await page.request.get(`/${org}?spazio=${forno}`)).text()
  expect(html).toContain('Il pane disegnato dal server')
  expect(html).not.toContain('Il pranzo di un altro cliente')

  const { complaints, reads } = await open(page, `/${org}?spazio=${forno}`)
  await expect(page.locator('[data-today-out]')).toContainText('Il pane disegnato dal server')
  await expect(page.locator('[data-today-out]')).not.toContainText('Il pranzo di un altro cliente')
  expect(complaints).toEqual([])
  expect(reads).not.toContain(`/api/v1/orgs/${org}/agenda`)
})

test('«Calendario» arrives with its days and the browser keeps them', async ({ page }) => {
  const { org, postId } = await agencyWithPost(page, 'Carlo Server')
  // the post's card: in the month on a computer, in the list on a phone
  const html = await (await page.request.get(`/${org}/calendario`)).text()
  expect(html).toContain(`data-post="${postId}"`)

  const { complaints, reads } = await open(page, `/${org}/calendario`)
  expect(complaints).toEqual([])
  expect(reads).not.toContain(`/api/v1/orgs/${org}/calendar`)
})
