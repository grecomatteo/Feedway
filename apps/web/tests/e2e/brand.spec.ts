import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { E2E_PASSWORD, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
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

const brandGroup = (page: Page) => page.getByRole('region', { name: 'Brand' })

test('the Owner picks a colour and a footer, sees them in the preview and keeps them', async ({
  page,
}) => {
  const owner = await newPerson('Olga Brand', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto(`/${owner.organizationSlug}/impostazioni`)
  const brand = brandGroup(page)
  // Feedway's orange until chosen
  await expect(brand.getByRole('radio', { name: 'Arancio Feedway, predefinito' })).toBeChecked()
  expect((await axe(page)).violations).toEqual([])

  await brand.locator('[data-brand-swatch="blue"]').click()
  await expect(brand.getByRole('radio', { name: 'Blu' })).toBeChecked()
  const preview = brand.locator('[data-brand-preview]')
  await expect(preview.locator('[data-accent]')).toHaveCSS('background-color', 'rgb(21, 101, 192)')
  await expect(preview.locator('[data-accent]')).toHaveCSS('color', 'rgb(255, 255, 255)')
  await brand.getByLabel('Piè delle email').fill('Agenzia Olga srl\nVia Roma 1, Bari')
  await expect(preview).toContainText('Via Roma 1, Bari')

  // a mid grey: said where it is typed, never sent
  await brand.getByLabel('Altro colore').fill('#808080')
  await expect(brand.getByText('né il testo bianco né quello scuro si leggono bene')).toBeVisible()
  await brand.getByLabel('Altro colore').fill('')
  await brand.locator('[data-brand-swatch="blue"]').click()

  await brand.getByRole('button', { name: 'Salva', exact: true }).click()
  const reauth = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await reauth.getByLabel('Password').fill(E2E_PASSWORD)
  await reauth.getByRole('button', { name: 'Conferma' }).click()
  await expect(brand.getByRole('status')).toHaveText('Modifiche salvate.')

  await page.reload()
  await expect(brandGroup(page).getByRole('radio', { name: 'Blu' })).toBeChecked()
  await expect(brandGroup(page).getByLabel('Piè delle email')).toHaveValue(
    'Agenzia Olga srl\nVia Roma 1, Bari',
  )
  expect((await axe(page)).violations).toEqual([])
})

test('an Admin sees the brand and cannot change it', async ({ page }) => {
  const admin = await newPerson('Ada Brand', 'admin')
  await signInWithTotp(page.request, admin)
  await page.goto(`/${admin.organizationSlug}/impostazioni`)
  const brand = brandGroup(page)
  // said once, at the top of Generali (review 1/12, n. 18)
  await expect(page.getByText("Solo l'Owner può cambiarle.")).toHaveCount(1)
  await expect(brand.getByText("Solo l'Owner può cambiarlo.")).toHaveCount(0)
  await expect(brand.getByRole('radio', { name: 'Blu' })).toBeDisabled()
  await expect(brand.getByLabel('Piè delle email')).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Salva', exact: true })).toHaveCount(0)
  expect((await axe(page)).violations).toEqual([])
})
