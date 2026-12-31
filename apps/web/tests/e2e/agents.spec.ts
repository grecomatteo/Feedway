import { createHash, randomBytes } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { overlaysClosed } from './support/overlays.ts'
import {
  adminQuery,
  E2E_PASSWORD,
  newMember,
  newPerson,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { settled } from './support/settled.ts'

// «Collega un agente» and «Agenti collegati» (plan 10 Task M2): the chat's request arrives through
// the public entry, the person answers on the panel, the connection shows in the settings.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(({ baseURL }) => {
  test.skip(
    !baseURL || !process.env.E2E_DATABASE_URL || !process.env.E2E_PUBLIC_URL,
    'e2e server not available',
  )
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const shots = process.env.E2E_SCREENSHOTS
/** A picture for the review, only when asked (E2E_SCREENSHOTS), named after the project. */
const shot = (page: Page, name: string) =>
  shots
    ? page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png`, fullPage: true })
    : Promise.resolve()

/** The public address, where the chats find the authorization server. */
const PUBLIC = process.env.E2E_PUBLIC_URL ?? ''
const CALLBACK = 'http://127.0.0.1:43123/callback'
const pub = (path: string, init?: RequestInit) =>
  fetch(`${PUBLIC}${path}`, { redirect: 'manual', ...init })

/** What a chat does before the browser opens: registers, then asks to be authorized. */
async function consentAddress(clientName: string): Promise<string> {
  const registered = await pub('/api/auth/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  expect(registered.status).toBe(201)
  const { client_id } = (await registered.json()) as { client_id: string }
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: CALLBACK,
    scope: 'read drafts schedule publish offline_access',
    state: 'stato',
    code_challenge: createHash('sha256').update(randomBytes(32)).digest('base64url'),
    code_challenge_method: 'S256',
    resource: `${PUBLIC}/mcp`,
  })
  const r = await pub(`/api/auth/oauth2/authorize?${query.toString()}`)
  expect(r.status).toBe(302)
  return r.headers.get('location') ?? ''
}

async function allowPublishing(organizationId: string) {
  await adminQuery(
    `update organizations
        set settings = jsonb_set(settings, '{agents}', '{"enabled": true, "maxScope": "publish", "dailyPostLimit": 100}')
      where id = $1`,
    [organizationId],
  )
}

test('a member connects a chat, chooses what it may do, and finds it in «Agenti e token»', async ({
  page,
}) => {
  const member = await newMember('Marta Agenti')
  await allowPublishing(member.organizationSlug)
  await signIn(page.request, member)
  // the chat's own address: the browser lands there with the code
  await page.route(`${CALLBACK}**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }),
  )

  await page.goto(await consentAddress('Agente di prova'))
  await expect(
    page.getByRole('heading', { level: 1, name: 'Collega Agente di prova' }),
  ).toBeVisible()
  await expect(page.getByText('Un programma su questo computer')).toBeVisible()
  const scopes = page.locator('[data-consent-scopes]')
  // reading is always there; publishing at once is never ticked by itself
  await expect(scopes.getByRole('checkbox', { name: /Vedere calendario e clienti/ })).toBeChecked()
  await expect(scopes.getByRole('checkbox', { name: /Vedere calendario e clienti/ })).toBeDisabled()
  await expect(scopes.getByRole('checkbox', { name: /Programmare/ })).toBeChecked()
  const publish = scopes.getByRole('checkbox', { name: /Pubblicare subito/ })
  await expect(publish).not.toBeChecked()
  await expect(publish).toBeEnabled()
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'agents-consent')

  await scopes.getByRole('checkbox', { name: /Programmare/ }).uncheck()
  await page.getByRole('button', { name: 'Collega', exact: true }).click()
  await page.waitForURL(`${CALLBACK}**`)
  const back = new URL(page.url())
  expect(back.searchParams.get('code')).toBeTruthy()
  expect(back.searchParams.get('iss')).toBe(`${PUBLIC}/api/auth`)

  await page.goto('/account/agenti')
  await expect(page.getByRole('textbox', { name: 'Indirizzo del server MCP' })).toHaveValue(
    `${PUBLIC}/mcp`,
  )
  const row = page.locator('[data-agent-row]')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Agente di prova')
  await expect(row).toContainText('Vedere calendario e clienti · Creare bozze e caricare file')
  await expect(row).not.toContainText('Programmare')
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'agents-mine')

  await row.getByRole('button', { name: 'Azioni per Agente di prova' }).click()
  await page.getByRole('menuitem', { name: 'Scollega' }).click()
  const dialog = page.getByRole('dialog', { name: 'Scollegare Agente di prova?' })
  await dialog.getByRole('button', { name: 'Scollega' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'scollegato.' })).toBeVisible()
  await expect(page.locator('[data-agent-row]')).toHaveCount(0)
})

test('the consent page shows what the agency does not allow, and a refusal goes back', async ({
  page,
}) => {
  const member = await newMember('Rita Rifiuta')
  await signIn(page.request, member)
  await page.route(`${CALLBACK}**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }),
  )
  await page.goto(await consentAddress('Agente prudente'))
  // by default the agency stops at scheduling
  const publish = page
    .locator('[data-consent-scopes]')
    .getByRole('checkbox', { name: /Pubblicare/ })
  await expect(publish).toBeDisabled()
  await expect(page.locator('[data-scope="publish"]')).toContainText(
    'Non permesso in questa agenzia',
  )
  await page.getByRole('button', { name: 'Rifiuta' }).click()
  await page.waitForURL(`${CALLBACK}**`)
  expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied')
})

test('a client from an unknown domain is named by its domain, with a warning', async ({ page }) => {
  const member = await newMember('Vera Vigile')
  await signIn(page.request, member)
  // only a metadata document (CIMD) brings a client from any domain, and the tests cannot
  // publish one: the request as the server reads such a client, calling itself «Claude»
  await page.route('**/api/v1/agents/consent/read', async (route) => {
    const res = await route.fetch()
    const body = (await res.json()) as { client: Record<string, unknown> }
    body.client = { name: 'Claude', host: 'sito-strano.example', local: false, known: false }
    await route.fulfill({ response: res, json: body })
  })
  await page.goto(await consentAddress('Agente travestito'))
  await expect(
    page.getByRole('heading', { level: 1, name: 'Collega sito-strano.example' }),
  ).toBeVisible()
  const warning = page.locator('[data-consent-unknown]')
  await expect(warning).toContainText('Questa app non è Claude né ChatGPT')
  await expect(warning).toContainText('Si presenta come «Claude»')
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'agents-consent-unknown')
})

test('a known client has no warning', async ({ page }) => {
  const member = await newMember('Nora Nota')
  await signIn(page.request, member)
  await page.goto(await consentAddress('Agente noto'))
  await expect(page.getByRole('heading', { level: 1, name: 'Collega Agente noto' })).toBeVisible()
  await expect(page.locator('[data-consent-unknown]')).toHaveCount(0)
})

test('signed out, the person signs in and comes back to the same request', async ({ page }) => {
  const member = await newMember('Sara Ritorno')
  await page.goto(await consentAddress('Agente di ritorno'))
  await expect(page).toHaveURL(/\/accedi\?dopo=/)
  await page.getByLabel('Email', { exact: true }).fill(member.email)
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD)
  await page.getByRole('button', { name: 'Accedi', exact: true }).click()
  await page.getByRole('button', { name: 'Non ora' }).click()
  await expect(page).toHaveURL(/\/agenti\/collega\?/)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Collega Agente di ritorno' }),
  ).toBeVisible()
})

test('someone in no agency is told so, and can still refuse', async ({ page }) => {
  const person = await newMember('Nina Senza Agenzia')
  await adminQuery('delete from organization_members where user_id = $1', [person.userId])
  await signIn(page.request, person)
  await page.route(`${CALLBACK}**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }),
  )
  await page.goto(await consentAddress('Agente senza casa'))
  await expect(
    page.getByRole('heading', { level: 1, name: 'Non sei in nessuna agenzia' }),
  ).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  await page.getByRole('button', { name: 'Rifiuta' }).click()
  await page.waitForURL(`${CALLBACK}**`)
  expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied')
})

test('a link already used or altered says so', async ({ page }) => {
  const member = await newMember('Luca Link')
  await signIn(page.request, member)
  const address = new URL(await consentAddress('Agente alterato'))
  address.searchParams.set('scope', 'read publish')
  await page.goto(address.toString())
  await expect(
    page.getByRole('heading', { level: 1, name: 'Questo collegamento non vale più' }),
  ).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
})

test('the Owner sees every agent, the guide and the rules, and turns the agents off', async ({
  page,
}) => {
  const owner = await newPerson('Olga Regole', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/impostazioni/agenti`)
  await expect(page.getByRole('heading', { name: 'Collega una chat' })).toBeVisible()
  // the list and the rules first, the guide last and closed (review 1/12, n. 7)
  const guide = page.getByRole('region', { name: 'Collega una chat' })
  const order = await page.locator('[data-settings-group] h2').allInnerTexts()
  expect(order.indexOf('Collega una chat')).toBeGreaterThan(order.indexOf('Regole dell’agenzia'))
  await expect(guide.getByText('Aggiungi connettore personalizzato', { exact: false })).toBeHidden()
  await guide.getByText('Come si collega, passo per passo').click()
  // the guide of each chat (plan 10 Task M10): Claude first, the others one click away
  await expect(
    guide.getByText('Aggiungi connettore personalizzato', { exact: false }),
  ).toBeVisible()
  await guide.getByRole('button', { name: 'Claude Code' }).click()
  await expect(guide.getByRole('button', { name: 'Claude Code' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(
    guide.getByText(`claude mcp add --transport http --scope user feedway ${PUBLIC}/mcp`),
  ).toBeVisible()
  await expect(
    guide.getByText(`claude plugin install feedway@feedway --config mcp_url=${PUBLIC}/mcp`, {
      exact: false,
    }),
  ).toBeVisible()
  await guide.getByRole('button', { name: 'Script' }).click()
  await expect(guide.getByText('Bearer $FEEDWAY_TOKEN', { exact: false })).toBeVisible()
  await guide.getByRole('button', { name: 'ChatGPT' }).click()
  await expect(guide.getByText('Su chatgpt.com apri', { exact: false })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'agents-guide-chatgpt')
  await guide.getByRole('button', { name: 'Claude', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Agenti collegati nell’agenzia' })).toBeVisible()
  await expect(page.getByText('Nessun agente collegato')).toBeVisible()
  const rules = page.getByRole('region', { name: 'Regole dell’agenzia' })
  await expect(rules.getByRole('switch', { name: 'Agenti nell’agenzia' })).toBeChecked()
  await expect(
    rules.getByRole('radio', { name: 'Programmare, spostare e annullare post' }),
  ).toBeChecked()
  await expect(
    rules
      .getByRole('textbox', { name: 'Post al giorno' })
      .or(rules.getByRole('spinbutton', { name: 'Post al giorno' })),
  ).toHaveValue('100')
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'agents-agency')

  // an hour later the change asks the password again
  await adminQuery(
    `update sessions set created_at = now() - interval '1 hour', reauthenticated_at = null
      where user_id = $1`,
    [owner.userId],
  )
  await rules.getByRole('switch', { name: 'Agenti nell’agenzia' }).click()
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await dialog.getByLabel('Password').fill(E2E_PASSWORD)
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Modifiche salvate.' })).toBeVisible()
  const [stored] = await adminQuery<{ agents: { enabled: boolean } }>(
    `select settings->'agents' as agents from organizations where id = $1`,
    [owner.organizationSlug],
  )
  expect(stored?.agents.enabled).toBe(false)
})

test('a personal token: made after a confirmation, shown once, then revoked (plan 10 Task M9)', async ({
  page,
  baseURL,
}) => {
  const member = await newMember('Tina Token')
  await signIn(page.request, member)
  // the confirmation is always asked when it is not recent
  await adminQuery(`update sessions set reauthenticated_at = null where user_id = $1`, [
    member.userId,
  ])
  await page.goto('/account/agenti')
  const tokens = page.locator('section').filter({ hasText: 'Token personali' })
  await expect(page.locator('[data-token-empty]')).toBeVisible()
  await page.locator('[data-token-new]').click()
  const panel = page.getByRole('dialog', { name: 'Nuovo token personale' })
  await panel.getByRole('textbox', { name: 'Nome' }).fill('Automazione n8n')
  // the agency stops at scheduling by default: publishing is not offered
  await expect(panel.getByRole('checkbox', { name: /Pubblicare/ })).toBeDisabled()
  await expect(panel.getByRole('checkbox', { name: /Vedere/ })).toBeChecked()
  await shot(page, 'tokens-form')
  await panel.getByRole('button', { name: 'Crea il token' }).click()
  const reauth = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await reauth.getByLabel('Password').fill(E2E_PASSWORD)
  await reauth.getByRole('button', { name: 'Conferma' }).click()

  const created = page.getByRole('dialog', { name: 'Token creato' })
  const field = created.getByRole('textbox', { name: 'Il token «Automazione n8n»' })
  await expect(field).toHaveValue(/^fwp_[A-Za-z0-9_-]{43}$/)
  const token = await field.inputValue()
  await expect(created).toContainText(`Authorization: Bearer ${token}`)
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'tokens-created')

  // it works for a script, without the panel's session
  const call = () =>
    fetch(new URL(`/api/v1/orgs/${member.organizationSlug}/workspaces`, baseURL), {
      headers: { authorization: `Bearer ${token}` },
    })
  expect((await call()).status).toBe(200)

  await created.getByRole('button', { name: 'Fatto, l’ho copiato' }).click()
  // fading out, the window would read as faint text
  await overlaysClosed(page)
  const row = page.locator('[data-token-row]')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Automazione n8n')
  await expect(row).toContainText('Vedere calendario e clienti · Creare bozze e caricare file')
  await expect(row).toContainText('Mai usato')
  // never shown again
  expect(await page.content()).not.toContain(token)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
  expect((await axe(page)).violations).toEqual([])
  await shot(page, 'tokens-list')

  await row.getByRole('button', { name: 'Azioni per Automazione n8n' }).click()
  await page.getByRole('menuitem', { name: 'Revoca' }).click()
  const confirm = page.getByRole('dialog', { name: 'Revocare «Automazione n8n»?' })
  await confirm.getByRole('button', { name: 'Revoca' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'non funziona più' })).toBeVisible()
  await expect(page.locator('[data-token-row]')).toHaveCount(0)
  await expect(tokens).toBeVisible()
  expect((await call()).status).toBe(401)
})
