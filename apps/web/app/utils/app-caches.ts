import { dropShared } from '~~/service-worker/share-inbox'

/**
 * «Esci» empties what the app keeps in the browser (plan 10, Tasks 8 and 9): the service worker's
 * caches, which hold only the panel's own files, and the files shared from the gallery and not
 * uploaded yet. Whoever uses the phone next starts from nothing of the last session. What cannot
 * be emptied does not stop the sign-out.
 */
export async function dropAppCaches(): Promise<void> {
  if (!import.meta.client) return
  try {
    if ('caches' in window) for (const key of await caches.keys()) await caches.delete(key)
  } catch {
    // private browsing can refuse the Cache API: nothing was kept there either
  }
  try {
    if ('indexedDB' in window) await dropShared()
  } catch {
    // the same for IndexedDB
  }
}
