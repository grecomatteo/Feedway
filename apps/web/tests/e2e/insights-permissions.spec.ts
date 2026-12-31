import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { connectedAgency } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { settled } from './support/settled.ts'

// The statistics' permissions (plan 12b, Task S1): optional like the cover's. Integrazioni → Meta
// says the statistics cannot be collected until the system user's token has them, and the first
// setup lists them apart from the required ones.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page, isMobile }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 })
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
const INSIGHTS_SCOPES = ['instagram_manage_insights', 'read_insights']

test('Integrazioni → Meta names the statistics permissions, until the token has them', async ({
  page,
  isMobile,
}) => {
  const owner = await newPerson('Sara Statistiche', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const { connectionId } = await connectedAgency(page.request, org)
  await page.goto(`/${org}/impostazioni/integrazioni/meta`)
  const row = page.locator(`[data-connection="${connectionId}"]`)
  await expect(row).toBeVisible()
  await expect(page.locator('[data-reminder="insights"]')).toContainText('Dettagli tecnici')
  await shot(page, 'integrazioni-permessi-statistiche', isMobile)
  await page.getByText('Dettagli tecnici', { exact: true }).click()
  const missing = page.locator('[data-insights-missing]')
  await expect(missing).toContainText('instagram_manage_insights')
  await expect(missing).toContainText('read_insights')
  // from the top: scrolled, the sticky bar of the phone lies over the rows (axe's target size)
  await page.evaluate(() => {
    window.scrollTo(0, 0)
  })
  expect((await axe(page)).violations).toEqual([])
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(isMobile ? 412 : 1440)

  // the daily check read them: the note goes, the cover's stays
  await adminQuery('update account_connections set scopes = scopes || $2::text[] where id = $1', [
    connectionId,
    INSIGHTS_SCOPES,
  ])
  await page.reload()
  await expect(row).toBeVisible()
  await expect(page.locator('[data-reminder="insights"]')).toHaveCount(0)
  await expect(page.locator('[data-insights-missing]')).toHaveCount(0)
  await expect(page.locator('[data-reminder="cover"]')).toHaveCount(1)
})
