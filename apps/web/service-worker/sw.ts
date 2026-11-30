/// <reference lib="webworker" />
/**
 * The panel's service worker (plan 10, Task 8, choice 11). It keeps only the panel's own files
 * (`rules.ts`): every page and every answer with data comes from the network. Without a network a
 * page shows «Sei senza rete». A new version waits until the person chooses «Ricarica».
 */
import {
  cacheName,
  CACHE_PREFIX,
  OFFLINE_PAGE,
  type PrecacheEntry,
  routeOf,
  SHARE_PATH,
} from './rules.ts'
import { dropStaleShared, pickShared, putShared } from './share-inbox.ts'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (PrecacheEntry | string)[] }

const entries: PrecacheEntry[] = self.__WB_MANIFEST.map((entry) =>
  typeof entry === 'string' ? { url: entry, revision: null } : entry,
)
const CACHE = cacheName(entries)
const urls = entries.map((entry) => new URL(entry.url, self.location.origin).pathname)

async function fill(): Promise<Cache> {
  const cache = await caches.open(CACHE)
  // past the HTTP cache: a file outside _nuxt/ keeps its name between versions
  await cache.addAll(urls.map((url) => new Request(url, { cache: 'reload' })))
  return cache
}

self.addEventListener('install', (event) => {
  event.waitUntil(fill())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // the files of older versions: they are never read again
      for (const key of await caches.keys())
        if (key.startsWith(CACHE_PREFIX) && key !== CACHE) await caches.delete(key)
      await dropStaleShared(Date.now()).catch(() => undefined)
      await self.clients.claim()
    })(),
  )
})

// «Ricarica» on the notice of a new version (virtual:pwa-register sends it); only the panel's own
// pages can reach a service worker, the origin check says so explicitly
self.addEventListener('message', (event) => {
  if (event.origin !== self.location.origin) return
  if ((event.data as { type?: unknown } | null)?.type === 'SKIP_WAITING') void self.skipWaiting()
})

/** From this version's cache; a file it misses (or a cache emptied by «Esci») comes from the network and is kept. */
async function fromCache(event: FetchEvent): Promise<Response> {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(event.request)
  if (hit) return hit
  const response = await fetch(event.request)
  // keeping it is a bonus: a full disk must not cost the page its file
  if (response.ok)
    event.waitUntil(cache.put(event.request, response.clone()).catch(() => undefined))
  event.waitUntil(keepOfflinePage().catch(() => undefined))
  return response
}

/** «Esci» empties the caches: the offline page comes back with the next file the panel loads. */
async function keepOfflinePage(): Promise<void> {
  const cache = await caches.open(CACHE)
  if (!(await cache.match(OFFLINE_PAGE))) await cache.add(OFFLINE_PAGE)
}

async function page(event: FetchEvent): Promise<Response> {
  try {
    const response = await fetch(event.request)
    event.waitUntil(keepOfflinePage().catch(() => undefined))
    return response
  } catch (error) {
    const offline = await caches.match(OFFLINE_PAGE)
    if (offline) return offline
    throw error
  }
}

/**
 * Android's share sheet (plan 10, Task 9): the files stay in the browser and the page opens. The
 * system's POST has no CSRF token, so it never reaches the server; a share that cannot be read
 * still opens the page, which then says there is nothing to upload.
 */
async function share(event: FetchEvent): Promise<Response> {
  const back = Response.redirect(new URL(SHARE_PATH, self.location.origin).href, 303)
  // Android's share sheet sends no referrer: a form of another site that names itself is refused
  // (one that hides its referrer is stopped by the page, which takes shares only in the app)
  const from = event.request.referrer
  if (from !== '' && new URL(from).origin !== self.location.origin) return back
  try {
    const form = await event.request.formData()
    const files = form.getAll('files').filter((value): value is File => value instanceof File)
    await putShared({ createdAt: Date.now(), ...pickShared(files) })
  } catch {
    // nothing kept: the page says so
  }
  return back
}

self.addEventListener('fetch', (event) => {
  const route = routeOf(event.request, self.location.origin)
  if (route === 'static') event.respondWith(fromCache(event))
  else if (route === 'page') event.respondWith(page(event))
  else if (route === 'share') event.respondWith(share(event))
})
