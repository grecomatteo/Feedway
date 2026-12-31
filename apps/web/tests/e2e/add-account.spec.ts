import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { META_MOCK } from '@app/meta-mock'
import { assignAccount, connectedAgency, metaApp, newWorkspace } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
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

test('add account: the system user token, then the accounts to import', async ({ page }) => {
  const owner = await newPerson('Olga Aggiunge', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await metaApp(page.request, org, { businessId: META_MOCK.businesses.agency })

  await page.goto(`/${org}/impostazioni/integrazioni/meta`)
  await page.getByRole('link', { name: 'Aggiungi account' }).first().click()
  await expect(page.getByRole('heading', { name: 'Aggiungi account', level: 2 })).toBeVisible()
  await page.getByRole('radio', { name: /Sì, è nel Business Manager dell'agenzia/ }).check()
  // the guide opens the agency's own Business Manager
  await expect(page.getByRole('link', { name: /Utenti di sistema/ })).toHaveAttribute(
    'href',
    new RegExp(`business_id=${META_MOCK.businesses.agency}`),
  )
  expect((await axe(page)).violations).toEqual([])

  // no system user yet: its token first
  await page.getByRole('button', { name: "Collega l'utente di sistema" }).click()
  const dialog = page.getByRole('dialog', { name: "Collega l'utente di sistema" })
  await dialog.getByLabel("Token dell'utente di sistema").fill(META_MOCK.tokens.systemUser)
  await dialog.getByRole('button', { name: 'Salva', exact: true }).click()

  // what the system user sees is proposed as clients, one per profile (spec §14.7)
  const proposals = page
    .getByRole('table', { name: 'Clienti da creare' })
    .or(page.getByRole('list', { name: 'Clienti da creare' }))
  await expect(page.getByRole('heading', { name: /Abbiamo trovato \d+ profili/ })).toBeVisible()

  // back from Meta with nothing imported yet: the system user is still known
  await page.reload()
  await page.getByRole('radio', { name: /Sì, è nel Business Manager dell'agenzia/ }).check()
  await expect(page.getByRole('button', { name: "Collega l'utente di sistema" })).toHaveCount(0)
  await page.getByRole('button', { name: 'Cerca nuovi account' }).click()
  for (const name of ['Studio Rossi', 'Bottega Verde'])
    await expect(
      proposals.getByLabel(`Crea il cliente ${name}`).filter({ visible: true }),
    ).toBeChecked()
  await page.mouse.move(0, 0)
  expect((await axe(page)).violations).toEqual([])
  await page.getByRole('button', { name: /^Crea \d+ clienti$/ }).click()
  await expect(page).toHaveURL(new RegExp(`/${org}/spazi$`))

  // the accounts are in, each in its client
  await page.goto(`/${org}/impostazioni/integrazioni/meta`)
  const list = page.getByRole('table', { name: 'Profili' })
  await expect(list).toContainText('Studio Rossi')
  await expect(list).toContainText('Bottega Verde')
})

test('add account: a profile back on Meta is reactivated in its client (E.2.4)', async ({
  page,
}) => {
  const owner = await newPerson('Olga Riattiva', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const accounts = await adminQuery<{ id: string; platform: string }>(
    "select id, platform from social_accounts where organization_id = $1 and name = 'Forno Luce'",
    [org],
  )
  for (const a of accounts) await assignAccount(page.request, org, client.id, a.id)
  // the sync closed its Instagram (taken from the system user on Meta), now given back
  const ig = accounts.find((a) => a.platform === 'instagram')?.id ?? ''
  await adminQuery('update social_accounts set active = false where id = $1', [ig])

  await page.goto(`/${org}/impostazioni/integrazioni/meta/aggiungi`)
  await page.getByRole('radio', { name: /Sì, è nel Business Manager dell'agenzia/ }).check()
  await page.getByRole('button', { name: 'Cerca nuovi account' }).click()
  const revive = page.locator('[data-match-revive]')
  await expect(revive).toContainText('Di nuovo su Meta, da riattivare')
  await expect(revive).toContainText('Forno Luce')
  // never among those where «nothing changes»
  await expect(
    page.getByRole('list', { name: 'Già nei tuoi clienti, non cambia niente' }),
  ).toHaveCount(0)
  await page.mouse.move(0, 0)
  expect((await axe(page)).violations).toEqual([])
  if (process.env.E2E_SCREENSHOTS)
    await revive.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/riattiva-prima.png` })
  await revive.getByRole('button', { name: 'Riattiva Forno Luce' }).click()
  await expect(revive.locator('[data-match-revived]')).toHaveText('Riattivato')
  await expect(revive.getByRole('status')).toHaveText('Forno Luce riattivato: pubblica di nuovo.')
  await expect(page.locator('#match-revive-title')).toBeFocused()
  if (process.env.E2E_SCREENSHOTS)
    await revive.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/riattiva-dopo.png` })
  // active again, in the same client, and no client created
  expect(
    await adminQuery<{ active: boolean }>('select active from social_accounts where id = $1', [ig]),
  ).toEqual([{ active: true }])
  expect(
    await adminQuery<{ workspace_id: string }>(
      'select workspace_id from workspace_accounts where account_id = $1',
      [ig],
    ),
  ).toEqual([{ workspace_id: client.id }])
  await expect(page).toHaveURL(/\/aggiungi$/)
})

test('add account: a client with a Business Manager of its own gets a message', async ({
  page,
}) => {
  const owner = await newPerson('Olga Partner', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await metaApp(page.request, org, { businessId: META_MOCK.businesses.agency })

  await page.goto(`/${org}/impostazioni/integrazioni/meta/aggiungi`)
  await page.getByRole('radio', { name: /è di un cliente con un Business Manager suo/ }).check()
  const message = page.getByRole('textbox', { name: 'Messaggio per il cliente' })
  await expect(message).toHaveValue(new RegExp(META_MOCK.businesses.agency))
  await expect(message).toHaveValue(/accesso come partner/)
  await expect(page.getByRole('button', { name: 'Copia' })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
})

test('add account: without the Meta app it says where to set it', async ({ page }) => {
  const owner = await newPerson('Olga Senza App', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/impostazioni/integrazioni/meta/aggiungi`)
  await expect(page.getByText("Prima serve l'app Meta dell'agenzia")).toBeVisible()
  await expect(page.getByRole('link', { name: 'Integrazioni → Meta' })).toHaveAttribute(
    'href',
    `/${owner.organizationSlug}/impostazioni/integrazioni/meta`,
  )
  await expect(page.getByRole('radio')).toHaveCount(0)
})
