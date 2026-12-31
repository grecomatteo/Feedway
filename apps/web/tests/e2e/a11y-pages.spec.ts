import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { designSample, type DesignSample } from './support/design-sample.ts'
import { oneStyle } from './support/one-style.ts'
import {
  adminQuery,
  inviteLink,
  newPerson,
  ownAddress,
  resetLink,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { settled } from './support/settled.ts'

// Every page of the panel under axe (plan 11, Task 10; RNF-07, WCAG 2.2 AA): each file of
// app/pages has its address here and is opened with the sample agency of the design references,
// at 1440 on a computer and 390 on a phone, in the light and the dark theme (the four projects).
// A page added without an entry here fails the first test, so no page stays out of the check.

test.use({ baseURL: process.env.E2E_BASE_URL })

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** Who opens the page: the sample's Owner, nobody, or one of the states before the panel. */
type Who = 'owner' | 'signedOut' | 'secondFactorSetup' | 'secondFactorCode' | 'agentConsent'

interface Checked {
  who: Who
  /** where the page is, from the sample; a function when it needs a link made for the run */
  path: (s: DesignSample, page: Page) => string | Promise<string>
  /** the address bar once the page is there, when it is not the path itself */
  lands?: RegExp
}
interface NotChecked {
  /** why the file is not opened on its own */
  skip: string
}
type Entry = Checked | NotChecked

const forno = (s: DesignSample) => s.clients['Forno Luce']?.slug ?? ''
const client = (s: DesignSample, rest = '') => `/${s.org}/spazi/${forno(s)}${rest}`
const firstPost = (s: DesignSample) => Object.values(s.posts)[0] ?? ''

/** Every file of app/pages, by its path there. */
export const PAGES: Record<string, Entry> = {
  // before the panel
  'index.vue': { who: 'signedOut', path: () => '/' },
  'accedi/index.vue': { who: 'signedOut', path: () => '/accedi' },
  'accedi/password-dimenticata.vue': {
    who: 'signedOut',
    path: () => '/accedi/password-dimenticata',
  },
  'accedi/secondo-fattore.vue': {
    who: 'secondFactorSetup',
    path: () => '/accedi/secondo-fattore',
  },
  'accedi/verifica.vue': { who: 'secondFactorCode', path: () => '/accedi/verifica' },
  'reimposta.vue': {
    who: 'signedOut',
    path: async (s) => resetLink(s.owner.userId),
    lands: /\/reimposta$/,
  },
  'attiva/[token].vue': {
    who: 'signedOut',
    path: async () => (await inviteLink(`a11y-${randomUUID().slice(0, 8)}@example.test`)).path,
  },
  'conferma-email.vue': { who: 'signedOut', path: () => '/conferma-email?t=scaduto' },
  'sicurezza/non-sono-stato-io.vue': {
    who: 'signedOut',
    path: () => '/sicurezza/non-sono-stato-io?t=scaduto',
  },
  'account-eliminato.vue': { who: 'signedOut', path: () => '/account-eliminato' },
  'privacy.vue': { who: 'signedOut', path: () => '/privacy' },
  'installa.vue': { who: 'signedOut', path: () => '/installa' },
  'agenti/collega.vue': { who: 'agentConsent', path: () => '' },

  // the person
  'account/index.vue': { who: 'owner', path: () => '/account' },
  'account/sicurezza.vue': { who: 'owner', path: () => '/account/sicurezza' },
  'account/dispositivi.vue': { who: 'owner', path: () => '/account/dispositivi' },
  'account/notifiche.vue': { who: 'owner', path: () => '/account/notifiche' },
  'account/agenti.vue': { who: 'owner', path: () => '/account/agenti' },
  'account/privacy.vue': { who: 'owner', path: () => '/account/privacy' },
  'account/prova-tastiera.vue': { who: 'owner', path: () => '/account/prova-tastiera' },
  'agenzie.vue': { who: 'owner', path: () => '/agenzie' },
  'condividi.vue': { who: 'owner', path: () => '/condividi' },

  // the platform (the sample's Owner is also the platform's administrator)
  'piattaforma/stato.vue': { who: 'owner', path: () => '/piattaforma/stato' },
  'piattaforma/email.vue': { who: 'owner', path: () => '/piattaforma/email' },
  'piattaforma/integrazioni.vue': { who: 'owner', path: () => '/piattaforma/integrazioni' },

  // the agency
  '[org]/index.vue': { who: 'owner', path: (s) => `/${s.org}` },
  '[org]/calendario.vue': { who: 'owner', path: (s) => `/${s.org}/calendario` },
  '[org]/piano.vue': { who: 'owner', path: (s) => `/${s.org}/piano` },
  '[org]/libreria.vue': { who: 'owner', path: (s) => `/${s.org}/libreria` },
  '[org]/notifiche.vue': { who: 'owner', path: (s) => `/${s.org}/notifiche` },
  '[org]/post/nuovo.vue': { who: 'owner', path: (s) => `/${s.org}/post/nuovo` },
  '[org]/condividi.vue': { who: 'owner', path: (s) => `/${s.org}/condividi` },
  '[org]/configurazione.vue': { who: 'owner', path: (s) => `/${s.org}/configurazione` },
  '[org]/privacy.vue': { skip: 'only sends on to account/privacy' },
  '[org]/utenti.vue': { who: 'owner', path: (s) => `/${s.org}/utenti` },
  '[org]/impostazioni/index.vue': { who: 'owner', path: (s) => `/${s.org}/impostazioni` },
  '[org]/impostazioni/registro.vue': {
    who: 'owner',
    path: (s) => `/${s.org}/impostazioni/registro`,
  },
  '[org]/impostazioni/agenti.vue': { who: 'owner', path: (s) => `/${s.org}/impostazioni/agenti` },
  '[org]/impostazioni/integrazioni/index.vue': {
    who: 'owner',
    path: (s) => `/${s.org}/impostazioni/integrazioni`,
  },
  '[org]/impostazioni/integrazioni/meta/index.vue': {
    who: 'owner',
    path: (s) => `/${s.org}/impostazioni/integrazioni/meta`,
  },
  '[org]/impostazioni/integrazioni/meta/aggiungi.vue': {
    who: 'owner',
    path: (s) => `/${s.org}/impostazioni/integrazioni/meta/aggiungi`,
  },
  '[org]/impostazioni/integrazioni/telegram/index.vue': {
    who: 'owner',
    path: (s) => `/${s.org}/impostazioni/integrazioni/telegram`,
  },
  '[org]/registro.vue': { skip: 'only sends on to [org]/impostazioni/registro' },
  '[org]/account/index.vue': { skip: 'only sends on to the clients’ profiles' },
  '[org]/account/aggiungi.vue': { skip: 'only sends on to the Meta integration' },

  // the clients
  '[org]/spazi/index.vue': { who: 'owner', path: (s) => `/${s.org}/spazi` },
  '[org]/spazi/[slug].vue': { skip: 'the frame of the client’s pages below' },
  '[org]/spazi/[slug]/index.vue': { who: 'owner', path: (s) => client(s) },
  '[org]/spazi/[slug]/calendario.vue': { who: 'owner', path: (s) => client(s, '/calendario') },
  '[org]/spazi/[slug]/contenuti.vue': { who: 'owner', path: (s) => client(s, '/contenuti') },
  '[org]/spazi/[slug]/libreria.vue': { who: 'owner', path: (s) => client(s, '/libreria') },
  '[org]/spazi/[slug]/statistiche.vue': { who: 'owner', path: (s) => client(s, '/statistiche') },
  '[org]/spazi/[slug]/account.vue': { skip: 'only sends on to the client’s Panoramica' },
  '[org]/spazi/[slug]/membri.vue': { who: 'owner', path: (s) => client(s, '/membri') },
  '[org]/spazi/[slug]/post/index.vue': { skip: 'only sends on to the client’s calendar, list' },
  '[org]/spazi/[slug]/post/[postId].vue': {
    who: 'owner',
    path: (s) => client(s, `/post/${firstPost(s)}`),
  },
  '[org]/spazi/[slug]/post/in-blocco.vue': {
    who: 'owner',
    path: (s) => client(s, '/post/in-blocco'),
  },

  // only for the automated tests: the server answers 404 outside them
  '__test/componenti.vue': { skip: 'test page, 404 in production' },
  '__test/sistema.vue': { skip: 'test page, 404 in production' },
}

/** The extra addresses of a page with views of its own (the calendar's three, the grid). */
const VIEWS: { name: string; who: Who; path: (s: DesignSample) => string }[] = [
  {
    name: 'calendario, settimana',
    who: 'owner',
    path: (s) => `/${s.org}/calendario?vista=settimana`,
  },
  { name: 'calendario, elenco', who: 'owner', path: (s) => `/${s.org}/calendario?vista=elenco` },
  { name: 'cliente, griglia', who: 'owner', path: (s) => client(s, '/calendario?vista=griglia') },
]

const pagesDir = fileURLToPath(new URL('../../app/pages/', import.meta.url))
function pageFiles(dir = pagesDir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return pageFiles(full)
    return name.endsWith('.vue') ? [relative(pagesDir, full)] : []
  })
}

test('every page of the panel is in the accessibility check', () => {
  const files = pageFiles().sort()
  expect(
    files.filter((f) => !(f in PAGES)),
    'pages missing from PAGES',
  ).toEqual([])
  expect(
    Object.keys(PAGES).filter((f) => !files.includes(f)),
    'entries of PAGES without a page',
  ).toEqual([])
})

const checked = Object.entries(PAGES).flatMap(([file, e]) =>
  'skip' in e ? [] : [{ name: file, ...e }],
)
type Item = { name: string; who: Who; path: Checked['path']; lands?: RegExp }
const items: Item[] = [...checked, ...VIEWS]

/** The sizes of the plan: 1440 on a computer, 390 on a phone. */
async function size(page: Page, isMobile: boolean) {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 })
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle')
  await expect(page.locator('h1').first()).toBeAttached()
  // the opening transitions end, so the colours axe reads are the final ones
  await page.waitForTimeout(300)
}

interface Found {
  page: string
  rule: string
  impact: string | null | undefined
  targets: string[]
}

async function audit(page: Page, name: string): Promise<Found[]> {
  await settled(page)
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  // the order of the headings and one h1 per page: axe files them as good practice, not WCAG,
  // but they are how a reader moves through a page (pre-1.0 review, accessibility 4)
  const headings = await new AxeBuilder({ page })
    .withRules(['heading-order', 'page-has-heading-one', 'empty-heading'])
    .analyze()
  return [...result.violations, ...headings.violations].map((v) => ({
    page: name,
    rule: v.id,
    impact: v.impact,
    targets: v.nodes.slice(0, 5).map((n) => `${n.target.join(' ')} · ${n.html.slice(0, 160)}`),
  }))
}

/**
 * Nothing goes sideways (WCAG 1.4.10): a phone 320 wide, a computer at 200% (1280×800 becomes
 * 640×400). Only the page itself: a table or a strip that scrolls inside its own box is allowed.
 */
async function reflow(page: Page, name: string, isMobile: boolean): Promise<Found[]> {
  const narrow = isMobile ? { width: 320, height: 640 } : { width: 640, height: 400 }
  await page.setViewportSize(narrow)
  await page.waitForTimeout(200)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  // one pixel is the rounding of a fractional width, not a page that scrolls
  if (overflow <= 1) return []
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').slice(0, 60)}`),
  )
  return [
    {
      page: name,
      rule: `reflow ${String(narrow.width)}: ${String(overflow)} px sideways`,
      impact: 'serious',
      targets: wide,
    },
  ]
}

/** A browser context of its own, signed out, at the project's size and theme. */
async function freshPage(browser: Browser, page: Page) {
  const ctx = await browser.newContext({
    viewport: page.viewportSize(),
    colorScheme: test.info().project.use.colorScheme ?? 'light',
    ...(process.env.E2E_BASE_URL && { baseURL: process.env.E2E_BASE_URL }),
    serviceWorkers: 'block',
  })
  const p = await ctx.newPage()
  await ownAddress(p)
  return p
}

/** The address of the agent's consent page, as an AI client opens it (agents.spec.ts). */
async function consentAddress(s: DesignSample): Promise<string> {
  await adminQuery(
    `update organizations set settings = jsonb_set(settings, '{agents}', '{"enabled": true, "maxScope": "schedule", "dailyPostLimit": 50}')
      where slug = $1 or id::text = $1`,
    [s.org],
  )
  const publicUrl = process.env.E2E_PUBLIC_URL ?? ''
  const pub = (path: string, init?: RequestInit) =>
    fetch(`${publicUrl}${path}`, { redirect: 'manual', ...init })
  const reg = await pub('/api/auth/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Assistente di prova',
      redirect_uris: ['http://127.0.0.1:43123/callback'],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  const { client_id } = (await reg.json()) as { client_id: string }
  const q = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: 'http://127.0.0.1:43123/callback',
    scope: 'read drafts schedule offline_access',
    state: 'a11y',
    code_challenge: createHash('sha256').update(randomBytes(32)).digest('base64url'),
    code_challenge_method: 'S256',
    resource: `${publicUrl}/mcp`,
  })
  const r = await pub(`/api/auth/oauth2/authorize?${q.toString()}`)
  return r.headers.get('location') ?? ''
}

async function open(page: Page, item: Item, s: DesignSample, browser: Browser): Promise<Page> {
  let target = page
  switch (item.who) {
    case 'owner':
      break
    case 'signedOut':
      target = await freshPage(browser, page)
      break
    case 'secondFactorSetup': {
      // an Admin without a second factor: the panel sends the session to set one up
      target = await freshPage(browser, page)
      await signIn(target.request, await newPerson('Ada Fattore', 'admin'))
      break
    }
    case 'secondFactorCode': {
      // an Admin with the authenticator app, signing in again with the password
      const person = await newPerson('Ugo Codice', 'admin')
      const setup = await freshPage(browser, page)
      await signInWithTotp(setup.request, person)
      await setup.context().close()
      target = await freshPage(browser, page)
      await signIn(target.request, person)
      break
    }
    case 'agentConsent':
      await page.goto(await consentAddress(s))
      await settle(page)
      return page
  }
  const path = await item.path(s, target)
  await target.goto(path)
  if (item.lands) await expect(target).toHaveURL(item.lands)
  else await expect(target).toHaveURL((u) => u.pathname === path.split('?')[0])
  await settle(target)
  return target
}

// the pages in a few groups, each with its own sample agency, so the projects' workers share them
const GROUPS = 4
for (let g = 0; g < GROUPS; g++) {
  const group = items.filter((_, i) => i % GROUPS === g)
  test(`axe on every page, group ${String(g + 1)} of ${String(GROUPS)}`, async ({
    page,
    browser,
    isMobile,
  }) => {
    test.skip(
      !process.env.E2E_BASE_URL || !process.env.E2E_DATABASE_URL,
      'e2e server not available',
    )
    test.setTimeout(240_000)
    await size(page, isMobile)
    await ownAddress(page)
    const s = await designSample(page, randomUUID().slice(0, 8))
    await adminQuery("update users set platform_role = 'admin' where id = $1", [s.owner.userId])
    const found: Found[] = []
    for (const item of group) {
      // a page that cannot be opened is one more finding: the others are still checked
      const shown = await open(page, item, s, browser).catch((e: unknown) => {
        found.push({ page: item.name, rule: 'not-opened', impact: null, targets: [String(e)] })
        return null
      })
      if (!shown) continue
      try {
        found.push(...(await audit(shown, item.name)))
        found.push(...(await oneStyle(shown, item.name, { phone: isMobile })))
        found.push(...(await reflow(shown, item.name, isMobile)))
      } finally {
        if (shown !== page) await shown.context().close()
        else await size(page, isMobile)
      }
    }
    expect(found).toEqual([])
  })
}
