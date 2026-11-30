/**
 * «Esci» empties the service worker's caches (plan 10, Task 8): they hold only the panel's own
 * files, never data, but whoever uses the phone next starts from nothing of the last session.
 * A cache that cannot be emptied does not stop the sign-out.
 */
export async function dropAppCaches(): Promise<void> {
  if (!import.meta.client || !('caches' in window)) return
  try {
    for (const key of await caches.keys()) await caches.delete(key)
  } catch {
    // private browsing can refuse the Cache API: nothing was kept there either
  }
}
