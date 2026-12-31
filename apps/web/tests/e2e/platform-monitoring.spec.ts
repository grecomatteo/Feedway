import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import {
  E2E_PASSWORD,
  adminQuery,
  newPerson,
  ownAddress,
  signInWithTotp,
} from './support/people.ts'
import { oneAtATime } from './support/platform.ts'
import { settled } from './support/settled.ts'

// Piattaforma → Integrazioni (plan 08 Task 9): the external watch. Its address points at a port
// nobody listens on, so «Prova» fails the same way every time. The worker's beats moved to
// Piattaforma → Stato (plan 11 Task 5, platform-status.spec.ts): a link points there.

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
const shot = (page: Page, name: string, isMobile: boolean) =>
  shots
    ? page.screenshot({
        path: `${shots}/${name}${isMobile ? '-telefono' : ''}.png`,
        fullPage: true,
      })
    : Promise.resolve()

const UNREACHABLE = 'https://127.0.0.1:9/ping/e2e-indirizzo-segreto'

test('the external watch, for the platform administrator', async ({ page, isMobile }) => {
  // the other projects may hold the turn for a while
  test.setTimeout(120_000)
  const admin = await newPerson('Matteo Piattaforma', 'owner')
  await adminQuery("update users set platform_role = 'admin' where id = $1", [admin.userId])
  await signInWithTotp(page.request, admin)

  await oneAtATime(async () => {
    await adminQuery("delete from integrations where kind = 'heartbeat'")
    await page.goto('/piattaforma/integrazioni')
    await expect(page.getByTestId('external-watch-state')).toHaveText('Da configurare')
    await expect(page.getByRole('region', { name: 'Come impostarla' })).toBeVisible()
    await expect(page.getByTestId('worker-moved').getByRole('link')).toHaveAttribute(
      'href',
      '/piattaforma/stato',
    )
    expect((await axe(page)).violations).toEqual([])
    await shot(page, 'monitoraggio-vuoto', isMobile)

    // only https
    const watch = page.getByRole('region', { name: 'Sorveglianza esterna' })
    await page.getByLabel('Indirizzo del controllo').fill('http://hc-ping.com/abc')
    await watch.getByRole('button', { name: 'Salva', exact: true }).click()
    const reauth = page.getByRole('dialog', { name: 'Conferma che sei tu' })
    await reauth.getByLabel('Password').fill(E2E_PASSWORD)
    await reauth.getByRole('button', { name: 'Conferma' }).click()
    await expect(page.getByText('L’indirizzo deve iniziare con https://')).toBeVisible()

    await page.getByLabel('Indirizzo del controllo').fill(UNREACHABLE)
    await watch.getByRole('button', { name: 'Salva', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Indirizzo salvato' })).toBeVisible()
    await expect(page.getByTestId('external-watch-state')).toHaveText(
      'In attesa della prima chiamata',
    )
    await expect(page.getByTestId('external-watch-last')).toHaveText(
      'Non ancora chiamato: succede entro un minuto',
    )

    await page.getByTestId('external-watch-test').click()
    await expect(page.getByTestId('external-watch-last')).toContainText(
      'Servizio non raggiungibile oggi alle',
    )
    await expect(page.getByTestId('external-watch-state')).toHaveText('Ultima chiamata fallita')
    // the address never comes back, nor sits in the page
    expect(await page.content()).not.toContain('e2e-indirizzo-segreto')
    expect((await axe(page)).violations).toEqual([])
    await shot(page, 'monitoraggio-impostato', isMobile)

    // a call that went well, as the job leaves it
    await adminQuery(
      `update integrations set state = jsonb_build_object(
         'lastAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'ok', true, 'status', 200, 'problem', null)
       where kind = 'heartbeat'`,
    )
    await page.reload()
    // working, no state is written: the last call says it
    await expect(page.getByTestId('external-watch-last')).toContainText('Riuscita oggi alle')
    await expect(page.getByTestId('external-watch-state')).toHaveCount(0)
    await shot(page, 'monitoraggio-attivo', isMobile)

    await page.getByTestId('external-watch-remove').click()
    const dialog = page.getByRole('dialog', { name: 'Togli la sorveglianza' })
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
    )
    expect((await axe(page)).violations).toEqual([])
    await dialog.getByTestId('external-watch-remove-confirm').click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('status').filter({ hasText: 'Sorveglianza tolta' })).toBeVisible()
    await expect(page.getByTestId('external-watch-state')).toHaveText('Da configurare')
  })
})
