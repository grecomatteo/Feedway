import { expect, type Page } from '@playwright/test'

/**
 * Waits until no menu or dialog is open or still closing. While one is, the rest of the page is
 * hidden from screen readers (`aria-hidden`, marked `data-aria-hidden`), and axe read at that
 * moment finds the hidden page's buttons focusable: a slow runner catches the close half done.
 */
export async function overlaysClosed(page: Page): Promise<void> {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-aria-hidden]')).toHaveCount(0)
}
