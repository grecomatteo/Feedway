import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { designSample } from './support/design-sample.ts'
import { newWorkspace } from './support/meta.ts'
import { newPerson, signInWithTotp } from './support/people.ts'

// Keyboard and zoom on the four pages used most (plan of the redesign, Task R9): Oggi, Clienti,
// the editor and Libreria. With the keyboard alone the page's main action is reached, and every
// stop on the way is on screen and shows where the focus is (WCAG 2.1.1, 2.4.7, 2.4.11). At 200%
// zoom (a 1280×800 screen becomes 640×400) nothing goes sideways and the action is still there
// (WCAG 1.4.4, 1.4.10).

test.use({ baseURL: process.env.E2E_BASE_URL })

interface MainPage {
  name: string
  path: (org: string, client: string) => string
  action: (page: Page) => Locator
}

const PAGES: MainPage[] = [
  {
    name: 'Oggi',
    path: (org) => `/${org}`,
    action: (page) => page.getByRole('link', { name: 'Nuovo post' }),
  },
  {
    name: 'Clienti',
    path: (org) => `/${org}/spazi`,
    action: (page) => page.getByRole('button', { name: 'Nuovo cliente' }),
  },
  {
    // «Programma» waits for a destination and a text: the first field of the post is the goal
    name: 'Editor',
    path: (org, client) => `/${org}/spazi/${client}/post/nuovo`,
    action: (page) => page.getByRole('textbox', { name: 'Testo comune' }),
  },
  {
    name: 'Libreria',
    path: (org) => `/${org}/libreria`,
    action: (page) => page.getByRole('button', { name: 'Carica', exact: true }),
  },
]

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
})

async function agency(page: Page) {
  const owner = await newPerson('Tina Tastiera', 'owner')
  await signInWithTotp(page.request, owner)
  const client = await newWorkspace(page.request, owner.organizationSlug, 'Forno Tasti')
  return { org: owner.organizationSlug, client: client.slug }
}

/** What the focused element looks like: on screen, and with an outline or a ring around it. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return null
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return {
      name: (el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40),
      onScreen: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0,
      ring: (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none',
    }
  })

for (const p of PAGES) {
  test(`${p.name}: the keyboard reaches the main action, every stop on screen and marked`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'a keyboard: computer only')
    const { org, client } = await agency(page)
    await page.goto(p.path(org, client))
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const action = p.action(page).locator('visible=true').first()
    await expect(action).toBeVisible()

    let reached = false
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press('Tab')
      const f = await focused(page)
      if (!f) continue
      expect(f.onScreen, `stop ${String(i + 1)} (${f.name}) on screen`).toBe(true)
      expect(f.ring, `stop ${String(i + 1)} (${f.name}) shows the focus`).toBe(true)
      reached = await action.evaluate((el) => el === document.activeElement)
    }
    expect(reached, `${p.name}: the main action is reached with Tab`).toBe(true)
  })

  test(`${p.name}: at 200% zoom nothing goes sideways and the action is there`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'the zoom of a computer screen')
    await page.setViewportSize({ width: 640, height: 400 })
    const { org, client } = await agency(page)
    await page.goto(p.path(org, client))
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    const action = p.action(page).locator('visible=true').first()
    await action.scrollIntoViewIfNeeded()
    await expect(action).toBeInViewport()
  })
}

// Plan 11, Task 10: menus, sheets and windows keep the focus inside and give it back to their
// button (WCAG 2.1.2, 2.4.3); «Vai ai post» in the calendar (2.4.1); what has the focus is never
// covered by the bars that stay on screen (2.4.11).

/** Where the focus is: inside the element that `selector` finds, or not. */
const focusInside = (page: Page, selector: string) =>
  page.evaluate((s) => document.activeElement?.closest(s) !== null, selector)

test('a menu, a window and a sheet keep the focus and give it back to their button', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'a keyboard: computer only')
  const s = await designSample(page, randomUUID().slice(0, 8))
  const forno = s.clients['Forno Luce']?.slug ?? ''

  // the «⋯» of a folder (the one error of the pre-1.0 review's axe run)
  await page.goto(`/${s.org}/spazi/${forno}/libreria`)
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Nuova cartella', exact: true }).click()
  await page.getByRole('textbox', { name: 'Nome della cartella' }).fill('Novembre')
  await page.getByRole('button', { name: 'Crea cartella' }).click()
  const column = page.getByRole('navigation', { name: 'Cartelle' })
  const more = column.getByRole('button', { name: 'Azioni per la cartella Novembre' })
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    expect(await focusInside(page, '[role="menu"]'), `Tab ${String(i + 1)} in the menu`).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(more).toBeFocused()

  // a window: «Nuovo cliente»
  await page.goto(`/${s.org}/spazi`)
  await page.waitForLoadState('networkidle')
  const create = page.getByRole('button', { name: 'Nuovo cliente' }).locator('visible=true')
  await create.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Nuovo cliente' })).toBeVisible()
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(await focusInside(page, '[role="dialog"]'), `Tab ${String(i + 1)} in the window`).toBe(
      true,
    )
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(create).toBeFocused()

  // a sheet: the day of the calendar
  await page.goto(`/${s.org}/calendario?vista=mese&da=2026-11-19`)
  await page.waitForLoadState('networkidle')
  const day = page.locator('[data-day="2026-11-19"] [data-day-open]')
  await day.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(await focusInside(page, '[role="dialog"]'), `Tab ${String(i + 1)} in the sheet`).toBe(
      true,
    )
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(day).toBeFocused()
})

test('«Vai ai post»: from the client’s calendar to its first post in a few Tabs', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'a keyboard: computer only')
  const s = await designSample(page, randomUUID().slice(0, 8))
  const forno = s.clients['Forno Luce']?.slug ?? ''
  await page.goto(`/${s.org}/spazi/${forno}/calendario?vista=mese&da=2026-11-19`)
  await expect(page.locator('[data-ready]')).toBeAttached()
  await page.waitForLoadState('networkidle')
  const skip = page.getByRole('button', { name: 'Vai ai post' })
  let stops = 0
  while (stops < 40 && !(await skip.evaluate((el) => el === document.activeElement))) {
    await page.keyboard.press('Tab')
    stops++
  }
  expect(stops, 'Tabs to «Vai ai post»').toBeLessThan(25)
  // it shows itself with the focus, then takes it to the first post of the month
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  const first = page.locator('[data-post], [data-plan]').locator('visible=true').first()
  await expect(first).toBeFocused()
})

/** What has the focus is not hidden under a bar that stays on screen (WCAG 2.4.11, level AA). */
const coveredFocus = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return null
    const inset = (a: number, b: number) => Math.min(Math.max(a + 2, (a + b) / 2), b - 2)
    const points = [
      [inset(r.left, r.right), inset(r.top, r.bottom)],
      [r.left + 2, r.top + 2],
      [r.right - 2, r.top + 2],
      [r.left + 2, r.bottom - 2],
      [r.right - 2, r.bottom - 2],
    ] as const
    const seen = points.some(([x, y]) => {
      const top = document.elementFromPoint(x, y)
      return top !== null && (el.contains(top) || top.contains(el))
    })
    return seen ? null : (el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40)
  })

const BARS: { name: string; path: (org: string, client: string) => string }[] = [
  { name: 'Oggi', path: (org) => `/${org}` },
  { name: 'Editor', path: (org, client) => `/${org}/spazi/${client}/post/nuovo` },
  { name: 'In blocco', path: (org, client) => `/${org}/spazi/${client}/post/in-blocco` },
  { name: 'Calendario', path: (org) => `/${org}/calendario?vista=elenco&da=2026-11-16` },
  { name: 'Utenti', path: (org) => `/${org}/utenti` },
]

for (const p of BARS) {
  test(`${p.name}: no Tab stop hides under the bars that stay on screen`, async ({
    page,
    isMobile,
  }) => {
    test.slow()
    const s = await designSample(page, randomUUID().slice(0, 8))
    const forno = s.clients['Forno Luce']?.slug ?? ''
    await page.goto(p.path(s.org, forno))
    await expect(page.locator('h1').first()).toBeAttached()
    await page.waitForLoadState('networkidle')
    const covered: string[] = []
    // forwards, then back: Shift+Tab scrolls the other way, under the bar at the top
    for (const key of ['Tab', 'Shift+Tab']) {
      for (let i = 0; i < (isMobile ? 40 : 60); i++) {
        await page.keyboard.press(key)
        const hidden = await coveredFocus(page)
        if (hidden !== null) covered.push(`${key} ${String(i + 1)}: ${hidden}`)
      }
    }
    expect(covered).toEqual([])
  })
}
