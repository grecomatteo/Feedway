import { randomUUID } from 'node:crypto'
import { devices, expect, test, type Page } from '@playwright/test'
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

test('«Calendario» on a phone: the server draws the first rows, the browser the rest', async ({
  page,
  browser,
}) => {
  const { org, postId } = await agencyWithPost(page, 'Lia Lista')
  // 44 more posts of the same client in the list's 42 days: more than the server draws
  await adminQuery(
    `with src as (select * from posts where id = $1),
          n as (select g, gen_random_uuid() as id from generate_series(1, 44) g)
     insert into posts
     select (jsonb_populate_record(null::posts, to_jsonb(src) || jsonb_build_object(
       'id', n.id, 'scheduled_at', now() + make_interval(hours => 3 + n.g * 12)))).*
     from src, n`,
    [postId],
  )
  await adminQuery(
    `insert into post_targets
     select (jsonb_populate_record(null::post_targets, to_jsonb(t) || jsonb_build_object(
       'id', gen_random_uuid(), 'post_id', p.id))).*
     from post_targets t join posts p on p.organization_id = t.organization_id
     where t.post_id = $1
       and not exists (select 1 from post_targets o where o.post_id = p.id)`,
    [postId],
  )
  // a phone says so in its hints: the server draws the list
  const html = await (
    await page.request.get(`/${org}/calendario`, { headers: { 'sec-ch-ua-mobile': '?1' } })
  ).text()
  expect(html.match(/data-post="/g)?.length).toBe(40)

  const phone = await browser.newContext({
    ...devices['Pixel 7'],
    baseURL: process.env.E2E_BASE_URL ?? '',
    timezoneId: 'Europe/Rome',
    serviceWorkers: 'block',
    storageState: await page.context().storageState(),
  })
  const tab = await phone.newPage()
  const { complaints } = await open(tab, `/${org}/calendario`)
  // the 46 posts of the agency's two clients, in the list
  await expect(tab.locator('[data-calendar-list] [data-post]')).toHaveCount(46)
  expect(complaints).toEqual([])
  await phone.close()
})
