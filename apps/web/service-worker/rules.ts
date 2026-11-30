/**
 * Which requests the service worker answers itself (plan 10, choice 11). Only the panel's own
 * files are ever cached: the build files, whose names change with every version, the fonts and
 * the brand's files.
 * Pages, API answers, media (`/m/*`) and everything else go to the network untouched, so no data
 * of a person is ever readable from the cache, and nothing old is ever shown.
 */

/**
 * `static`: from the cache of this version; `page`: network, offline page when unreachable;
 * `share`: files from Android's share sheet (share-inbox.ts); `pass`: not touched.
 */
export type Route = 'static' | 'page' | 'share' | 'pass'

/** The manifest's `share_target.action`. */
export const SHARE_PATH = '/condividi'

export interface RequestShape {
  url: string
  method: string
  mode: RequestMode
}

export interface PrecacheEntry {
  url: string
  revision: string | null
}

export const CACHE_PREFIX = 'feedway-static-'
export const OFFLINE_PAGE = '/offline.html'

export function routeOf(request: RequestShape, origin: string): Route {
  const url = new URL(request.url)
  if (url.origin !== origin) return 'pass'
  if (request.method === 'POST' && url.pathname === SHARE_PATH) return 'share'
  if (request.method !== 'GET') return 'pass'
  if (request.mode === 'navigate') return 'page'
  // builds/ holds the manifest Nuxt reads to notice a new version: its name never changes
  if (url.pathname.startsWith('/_nuxt/') && !url.pathname.startsWith('/_nuxt/builds/'))
    return 'static'
  // the fonts and the logo: the offline page shows them without a network
  if (url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/brand/')) return 'static'
  return 'pass'
}

/** One cache per version, named after the build's files: a new version starts from an empty one. */
export function cacheName(entries: readonly PrecacheEntry[]): string {
  const key = entries
    .map((entry) => `${entry.url} ${entry.revision ?? ''}`)
    .sort()
    .join('\n')
  // FNV-1a, 32 bits: a name, not a security boundary
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${CACHE_PREFIX}${(hash >>> 0).toString(36)}`
}
