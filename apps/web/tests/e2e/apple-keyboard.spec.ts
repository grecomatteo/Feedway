import { devices, expect, test, type Page } from '@playwright/test'
import { newWorkspace } from './support/meta.ts'
import { newPerson, signInWithTotp } from './support/people.ts'

// The keyboard of an iPhone in the web app (prova 0.20.0, punti 17 e 18; Matteo: «Niente app per
// ora»). On Apple's touch screens the fields keep their spellchecker, which corrects as one
// types (prova 0.21.0, C.5.2); a tap outside a field, on nothing that acts, closes the keyboard;
// a tap at the foot of the post's text keeps it. Chromium
// with an iPhone's user agent: the keyboard itself is iOS's, and the real iPhone is in the guide.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
})

async function newPost(page: Page) {
  const owner = await newPerson('Ivo Tastiera', 'owner')
  await signInWithTotp(page.request, owner)
  const client = await newWorkspace(page.request, owner.organizationSlug, 'Forno Tasti')
  await page.goto(`/${owner.organizationSlug}/spazi/${client.slug}/post/nuovo`)
  const caption = page.getByRole('textbox', { name: 'Testo comune' })
  await expect(caption).toBeVisible()
  return caption
}

/** A finger down and up on the first `selector`, `moved` pixels apart, with no default action. */
const touch = (page: Page, selector: string, moved = 0) =>
  page.evaluate(
    ({ selector, moved }) => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(selector)
      const r = el.getBoundingClientRect()
      const at = (dy: number) =>
        new Touch({
          identifier: 1,
          target: el,
          clientX: r.left + 4,
          clientY: r.top + 4 + dy,
        })
      const down = at(0)
      const up = at(moved)
      el.dispatchEvent(
        new TouchEvent('touchstart', { bubbles: true, touches: [down], changedTouches: [down] }),
      )
      el.dispatchEvent(
        new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [up] }),
      )
    },
    { selector, moved },
  )

const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id ?? null)

test.describe('on an iPhone', () => {
  test.use({
    userAgent: devices['iPhone 15'].userAgent,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })

  test('the fields keep their spellchecker; a tap outside closes the keyboard', async ({
    page,
  }) => {
    const caption = await newPost(page)
    // spellcheck="false" took the iPhone's corrector away and kept the address (prova 0.21.0)
    await expect(caption).not.toHaveAttribute('spellcheck', 'false')
    await expect(page.locator('#post-note')).not.toHaveAttribute('spellcheck', 'false')

    await caption.tap()
    await expect.poll(() => focusedId(page)).toBe('post-caption-text')
    // Chromium moves the focus by itself on a tap, Safari does not: the touches alone, as the
    // listener sees them
    // the foot of the box, by the counters: still writing
    await touch(page, '[data-counters]')
    expect(await focusedId(page)).toBe('post-caption-text')
    // a finger that scrolls the page is no tap
    await touch(page, 'h1', 40)
    expect(await focusedId(page)).toBe('post-caption-text')
    // the page's title acts on nothing: the keyboard closes
    await touch(page, 'h1')
    await expect.poll(() => focusedId(page)).not.toBe('post-caption-text')
  })
})

test('a computer keeps the spellchecker', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a computer only')
  const caption = await newPost(page)
  await expect(caption).not.toHaveAttribute('spellcheck', 'false')
})
