import { chromium, devices, type Browser, type BrowserContext } from '@playwright/test'
import type { LcpResult } from './stats.ts'

// LCP of the panel's pages on a slow phone (plan 11 Task 6, RNF-05): the CPU four times slower
// and Chrome's «Slow 4G» (150 ms, 1.6 Mbit/s down, 750 kbit/s up, ×0.9 as DevTools applies it),
// a fresh browser context each run, so nothing comes from the cache.

const SLOW_4G = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024 * 0.9) / 8,
  uploadThroughput: (750 * 1024 * 0.9) / 8,
}

// a phone's own user agent too: the panel's server draws the calendar's list for a phone, which it
// knows from the browser's hints (Sec-CH-UA-Mobile, else the user agent); with a computer's, it
// would draw the month and the page would read its list again (plan 11 Task 7)
const PHONE = {
  userAgent: devices['Pixel 7'].userAgent,
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  locale: 'it-IT',
  timezoneId: 'Europe/Rome',
}

/**
 * The largest contentful paint of the page, once it has settled; null when none came. A string:
 * it runs in the page, whose types (the DOM's PerformanceObserver) are not Node's.
 */
const READ_LCP = `new Promise((resolve) => {
  let last = null
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) last = entry.startTime
  }).observe({ type: 'largest-contentful-paint', buffered: true })
  // LCP stops at the first input; the page is quiet by now, so the last entry is the one
  setTimeout(() => resolve(last), 1000)
})`

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>

/** Signs in once in the browser, as the panel does, and keeps the cookies for every run. */
async function signedInState(
  browser: Browser,
  panelUrl: URL,
  person: { email: string; password: string },
): Promise<StorageState> {
  const context = await browser.newContext({ baseURL: panelUrl.origin })
  try {
    const res = await context.request.post('/api/auth/sign-in/email', {
      headers: { origin: panelUrl.origin, 'x-app-request': '1' },
      data: person,
    })
    if (res.status() !== 200) throw new Error(`browser sign-in answered ${String(res.status())}`)
    return await context.storageState()
  } finally {
    await context.close()
  }
}

export async function measureLcp(
  panelUrl: URL,
  person: { email: string; password: string },
  pages: readonly { name: string; path: string }[],
  opts: { runs: number; executablePath?: string },
): Promise<LcpResult> {
  const browser: Browser = await chromium.launch(
    opts.executablePath === undefined ? {} : { executablePath: opts.executablePath },
  )
  const result: LcpResult = { runsMs: Object.fromEntries(pages.map((p) => [p.name, []])) }
  try {
    const state = await signedInState(browser, panelUrl, person)
    for (let run = 0; run < opts.runs; run += 1)
      for (const page of pages) {
        const context = await browser.newContext({ ...PHONE, storageState: state })
        const tab = await context.newPage()
        const cdp = await context.newCDPSession(tab)
        await cdp.send('Network.enable')
        await cdp.send('Network.emulateNetworkConditions', SLOW_4G)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        const res = await tab.goto(new URL(page.path, panelUrl).toString(), {
          waitUntil: 'networkidle',
          timeout: 60_000,
        })
        // an error page is not the page to measure
        if (res?.ok() !== true)
          throw new Error(`«${page.name}» answered ${String(res?.status() ?? 'nothing')}`)
        if (new URL(tab.url()).pathname.startsWith('/accedi'))
          throw new Error(`«${page.name}» sent the browser to the sign-in page`)
        const lcp = await tab.evaluate<number | null>(READ_LCP)
        if (lcp !== null) result.runsMs[page.name]?.push(Math.round(lcp))
        await context.close()
      }
  } finally {
    await browser.close()
  }
  return result
}
