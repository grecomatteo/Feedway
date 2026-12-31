import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { adminQuery, E2E_PASSWORD, newMember, newPerson, signIn } from './support/people.ts'
import { openUserMenu } from './support/menu.ts'
import { classicScrollbar } from './support/scrollbar.ts'

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
})

test('profile edits are saved and theme follows the user to a new device', async ({
  page,
  browser,
  baseURL,
}) => {
  const person = await newMember()
  await signIn(page.request, person)
  await page.goto('/account')
  await expect(page.getByRole('heading', { level: 1, name: 'Impostazioni' })).toBeVisible()

  // the fields save when they are left changed (screen 23 has no «Salva»)
  const profile = page.getByRole('region', { name: 'Profilo' })
  await profile.getByRole('textbox', { name: 'Soprannome' }).fill('Teo')
  await profile.getByRole('textbox', { name: 'Soprannome' }).blur()
  await expect(profile.getByRole('status')).toHaveText('Modifiche salvate.')
  await page.reload()
  await expect(profile.getByRole('textbox', { name: 'Soprannome' })).toHaveValue('Teo')

  const preferences = page.getByRole('region', { name: 'Preferenze' })
  await preferences.getByRole('button', { name: 'Scuro' }).click()
  await expect(
    preferences.getByRole('status').filter({ hasText: 'Modifiche salvate.' }),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)

  // another browser, signed in from scratch: the theme comes with the profile
  const other = await browser.newContext({ baseURL: baseURL ?? '', colorScheme: 'light' })
  try {
    const elsewhere = await other.newPage()
    await signIn(elsewhere.request, person)
    await elsewhere.goto('/account')
    await expect(elsewhere.getByRole('textbox', { name: 'Soprannome' })).toHaveValue('Teo')
    await expect(elsewhere.locator('html')).toHaveClass(/dark/)
  } finally {
    await other.close()
  }
})

test('the theme button keeps the choice in the profile, so a new visit keeps it', async ({
  page,
  browser,
  baseURL,
}) => {
  const person = await newMember()
  await signIn(page.request, person)
  await page.goto('/account')
  await expect(page.getByRole('heading', { level: 1, name: 'Impostazioni' })).toBeVisible()
  // a new person follows the system until the first choice
  const wasDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
  if (wasDark) await expect(page.locator('html')).toHaveClass(/dark/)
  else await expect(page.locator('html')).not.toHaveClass(/dark/)
  const saved: number[] = []
  page.on('response', (r) => {
    if (r.url().endsWith('/api/v1/me') && r.request().method() === 'PATCH') saved.push(r.status())
  })
  const html = page.locator('html')
  // under load the first click can land before the page is interactive: click until it turns
  // (a click that did turn it is never repeated: a second one would turn it back)
  const turned = async () => wasDark !== /\bdark\b/.test((await html.getAttribute('class')) ?? '')
  // the theme is in the user menu, beside «Esci»
  const menu = await openUserMenu(page, person.name)
  await menu
    .getByRole('menuitem', { name: wasDark ? 'Passa al tema chiaro' : 'Passa al tema scuro' })
    .click()
  await expect.poll(turned).toBe(true)
  await page.keyboard.press('Escape')
  // the page may save the same choice once more when its own copy of the profile arrives later
  await expect.poll(() => saved.length).toBeGreaterThan(0)
  expect(saved.every((status) => status === 200)).toBe(true)
  // the page's own preferences show the new choice, so saving them keeps it
  await expect(
    page
      .getByRole('region', { name: 'Preferenze' })
      .getByRole('button', { name: wasDark ? 'Chiaro' : 'Scuro' }),
  ).toHaveAttribute('aria-pressed', 'true')

  // another browser whose system says the opposite: the profile wins
  const other = await browser.newContext({
    baseURL: baseURL ?? '',
    colorScheme: wasDark ? 'dark' : 'light',
  })
  try {
    const elsewhere = await other.newPage()
    await signIn(elsewhere.request, person)
    await elsewhere.goto('/account')
    if (wasDark) await expect(elsewhere.locator('html')).not.toHaveClass(/dark/)
    else await expect(elsewhere.locator('html')).toHaveClass(/dark/)
  } finally {
    await other.close()
  }
})

test('the theme chosen before signing in stays after it, and a profile that never chose takes it', async ({
  page,
}) => {
  const html = page.locator('html')
  await page.goto('/accedi')
  const wasDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const turned = async () => wasDark !== /\bdark\b/.test((await html.getAttribute('class')) ?? '')
  // (a click that did turn it is never repeated: a second one would turn it back)
  await expect(async () => {
    if (!(await turned()))
      await page.getByRole('button', { name: 'Passa al tema chiaro o scuro' }).click()
    expect(await turned()).toBe(true)
  }).toPass()
  const chosen = wasDark ? 'light' : 'dark'

  // an Admin owes the second factor: the next page keeps the choice, the profile waits
  const halfway = await newPerson('Bice Admin', 'admin')
  await page.getByLabel('Email', { exact: true }).fill(halfway.email)
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD)
  await page.getByRole('button', { name: 'Accedi', exact: true }).click()
  await expect(page).toHaveURL(/\/accedi\/secondo-fattore$/)
  expect(await turned()).toBe(true)
  await page.getByRole('button', { name: 'Esci' }).first().click()
  await expect(page).toHaveURL(/\/accedi/)

  // a person with a full session: the profile takes the choice (signed in by the API, so the
  // per-address sign-in limit stays out of this test)
  const person = await newMember()
  await signIn(page.request, person)
  await page.goto('/account')
  expect(await turned()).toBe(true)
  await expect
    .poll(async () => {
      const rows = await adminQuery<{ theme: string }>('select theme from users where id = $1', [
        person.userId,
      ])
      return rows[0]?.theme
    })
    .toBe(chosen)
})

test('after a light or dark choice, «Automatico» in the preferences sticks', async ({ page }) => {
  const person = await newMember()
  await signIn(page.request, person)
  await page.goto('/account')
  const preferences = page.getByRole('region', { name: 'Preferenze' })
  // the choice saves at once
  await preferences.getByRole('button', { name: 'Scuro' }).click()
  await expect(
    preferences.getByRole('status').filter({ hasText: 'Modifiche salvate.' }),
  ).toBeVisible()
  await expect
    .poll(
      async () =>
        (
          await adminQuery<{ theme: string }>('select theme from users where id = $1', [
            person.userId,
          ])
        )[0]?.theme,
    )
    .toBe('dark')
  await preferences.getByRole('button', { name: 'Automatico' }).click()
  const theme = async () =>
    (
      await adminQuery<{ theme: string }>('select theme from users where id = $1', [person.userId])
    )[0]?.theme
  // give a stray save the time to land, then read again after a reload
  await page.waitForTimeout(1000)
  expect(await theme()).toBe('system')
  await page.reload()
  await expect(preferences.getByRole('button', { name: 'Automatico' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.waitForTimeout(1000)
  expect(await theme()).toBe('system')
})

// 0.21.5 trial, 5.A.6: at 1024 px, beside the settings' column, «Automatico» was cut on the right
test('on a laptop the three choices of «Tema» are all in view', async ({ page, isMobile }) => {
  test.skip(isMobile, 'computer widths only')
  await signIn(page.request, await newMember())
  for (const width of [1024, 1100, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/account')
    await expect(page.locator('[data-ready]')).toBeAttached()
    await classicScrollbar(page)
    const theme = page.getByRole('group', { name: 'Tema' })
    // the system font changes with the machine: a wider one must fit too
    await theme.evaluate((el) => {
      el.style.letterSpacing = '0.03em'
    })
    await expect(theme.getByRole('button', { name: 'Automatico' })).toBeVisible()
    if (width === 1024 && process.env.E2E_SCREENSHOTS)
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/impostazioni-1024.png` })
    expect(
      await theme.evaluate((el) => el.scrollWidth - el.clientWidth),
      `«Tema» cut at ${String(width)}`,
    ).toBeLessThanOrEqual(0)
  }
})

test('a wrong nickname gets its error next to the field', async ({ page }) => {
  const person = await newMember()
  await signIn(page.request, person)
  await page.goto('/account')
  const profile = page.getByRole('region', { name: 'Profilo' })
  await profile.getByRole('textbox', { name: 'Soprannome' }).fill('a'.repeat(31))
  await profile.getByRole('textbox', { name: 'Soprannome' }).blur()
  await expect(profile.getByText('Il soprannome può avere al massimo 30 caratteri')).toBeVisible()
})

test('without a session the account page leads to the sign-in page', async ({ page }) => {
  await page.goto('/account')
  await expect(page).toHaveURL(/\/accedi\?dopo=/)
})

test('the confirmation page refuses a link that does not work', async ({ page }) => {
  await page.goto('/conferma-email?t=link-non-valido')
  await page.getByRole('button', { name: 'Conferma il nuovo indirizzo' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  // the token does not stay in the address bar
  expect(new URL(page.url()).search).toBe('')
})

test('profile and confirmation pages have no a11y violations', async ({ page }) => {
  const person = await newMember()
  await signIn(page.request, person)
  for (const path of ['/account', '/conferma-email?t=prova']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (path === '/account')
      await expect(page.getByRole('textbox', { name: 'Soprannome' })).toBeVisible()
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze()
    expect(results.violations).toEqual([])
  }
})
