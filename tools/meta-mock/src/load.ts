import type { Fixtures } from './fixtures.ts'

// The load test's world (plan 11 Task 6, spec §6.4): many agencies, each with its own system
// user, business and pages with an Instagram profile, generated next to the fixtures. Ids follow
// Meta's shape (digits) and never collide with the fixtures' (prefixes 1–6 there, 7–9 here).

export interface LoadWorld {
  agencies: number
  /** Facebook pages of each agency, each with its Instagram profile: twice as many accounts. */
  pagesPerAgency: number
}

const id = (prefix: string, n: number) => `${prefix}${String(n).padStart(14, '0')}`

/** The ids and token of agency `a` (from 0) and of its page `p` (from 0). */
export const LOAD = {
  token: (a: number) => `mock-load-token-${String(a)}`,
  systemUser: (a: number) => id('71', a),
  business: (a: number) => id('72', a),
  page: (a: number, p: number) => id('81', a * 1000 + p),
  instagram: (a: number, p: number) => id('91', a * 1000 + p),
} as const

const SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
  'business_management',
  'public_profile',
]

/** Adds the load test's agencies to the fixtures, in place. */
export function addLoadWorld(data: Fixtures, world: LoadWorld): void {
  for (let a = 0; a < world.agencies; a += 1) {
    const user = LOAD.systemUser(a)
    const business = LOAD.business(a)
    const pages = Array.from({ length: world.pagesPerAgency }, (_, p) => LOAD.page(a, p))
    const profiles = Array.from({ length: world.pagesPerAgency }, (_, p) => LOAD.instagram(a, p))
    data.objects[business] = { id: business, name: `Agenzia di carico ${String(a + 1)}` }
    data.objects[user] = { id: user, name: `Feedway (carico ${String(a + 1)})` }
    pages.forEach((page, p) => {
      const ig = profiles[p] ?? ''
      data.objects[page] = {
        id: page,
        name: `Pagina ${String(a + 1)}.${String(p + 1)}`,
        category: 'Negozio',
        instagram_business_account: { ref: ig },
      }
      data.objects[ig] = {
        id: ig,
        username: `carico.${String(a + 1)}.${String(p + 1)}`,
        name: `Profilo ${String(a + 1)}.${String(p + 1)}`,
      }
      data.tokens[`mock-page-token-${page}`] = { subject: page, business, visible: [page, ig] }
      data.edges[`${ig}/content_publishing_limit`] = [
        { quota_usage: 0, config: { quota_total: 50, quota_duration: 86400 } },
      ]
    })
    data.edges[`${user}/accounts`] = pages.map((page) => ({
      ref: page,
      access_token: `mock-page-token-${page}`,
      tasks: ['ADVERTISE', 'ANALYZE', 'CREATE_CONTENT', 'MESSAGING', 'MODERATE', 'MANAGE'],
    }))
    data.edges[`${user}/assigned_instagram_accounts`] = [...profiles]
    data.edges[`${user}/businesses`] = [business]
    data.edges[`${business}/owned_pages`] = [...pages]
    data.edges[`${business}/client_pages`] = []
    data.edges[`${business}/instagram_business_accounts`] = []
    data.tokens[LOAD.token(a)] = {
      subject: user,
      business,
      visible: [user, business, ...pages, ...profiles],
      debug: {
        app_id: data.app.id,
        type: 'SYSTEM_USER',
        application: data.app.name,
        expires_at: 0,
        data_access_expires_at: 0,
        is_valid: true,
        issued_at: 1762128000,
        scopes: SCOPES,
        granular_scopes: SCOPES.filter((s) => s !== 'public_profile').map((scope) => ({ scope })),
        user_id: user,
      },
    }
  }
}

/**
 * How long Meta takes to answer, in milliseconds, by kind of call. Estimates, not measured: the
 * recordings of the tests on real Meta keep the answers, not their times (D-148). The slow
 * calls are the ones that create or publish (Meta downloads the file first).
 */
export const META_LATENCY_MS = {
  read: 250,
  /** POST /{ig}/media, /{page}/photos with published=false */
  create: 1500,
  /** POST /{ig}/media_publish, /{page}/photos, /{page}/feed */
  publish: 2000,
} as const

export type Latency = (method: string, path: string) => number

/** Meta's times above, ±20 % so that calls started together do not end together. */
export const metaLatency: Latency = (method, path) => {
  const base =
    method === 'GET'
      ? META_LATENCY_MS.read
      : /\/(media_publish|feed)$/.test(path)
        ? META_LATENCY_MS.publish
        : /\/(media|photos)$/.test(path)
          ? META_LATENCY_MS.create
          : META_LATENCY_MS.read
  return Math.round(base * (0.8 + Math.random() * 0.4))
}
