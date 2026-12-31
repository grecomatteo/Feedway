import type { Page } from '@playwright/test'

/**
 * Waits for the page's transitions to end: a window still fading in has faded colors, which axe
 * reads as too little contrast. Endless animations (a spinner) and paused ones never end: left out.
 */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity,
        )
        .map((a) => a.finished.catch(() => undefined)),
    ),
  )
}
