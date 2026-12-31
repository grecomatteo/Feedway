import type { Page } from '@playwright/test'

/** The room a Windows scrollbar takes from the page: the test browser draws it over the content. */
export async function classicScrollbar(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.paddingRight = '17px'
  })
}
