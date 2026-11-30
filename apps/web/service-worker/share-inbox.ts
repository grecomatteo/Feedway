/**
 * «Condividi verso Feedway» (plan 10, Task 9, P9, choice 12). Android's share sheet posts the
 * files to `/condividi`; the service worker keeps them here, in the browser, and opens the page,
 * which uploads them with the panel's own upload. The server never receives a share directly.
 * One share at a time: a new one replaces the last. Used by the service worker and by the page.
 */

/** The most files of one upload (spec §11.1): a share keeps the first ones. */
export const SHARE_LIMIT = 20
/**
 * The most bytes one share keeps in the browser: a few videos at the upload's limit. A file past
 * it is left out, so a page of another site that posts to /condividi cannot fill the phone.
 */
export const SHARE_MAX_BYTES = 2_000_000_000
/** How long the files wait, the sign-in included. */
export const SHARE_TTL_MS = 30 * 60 * 1000

export interface SharedBatch {
  createdAt: number
  files: File[]
  /** files left out: not a photo or a video, past the twentieth, or past the bytes of a share */
  dropped: number
}

export function pickShared(files: readonly File[]): { files: File[]; dropped: number } {
  const kept: File[] = []
  let bytes = 0
  for (const f of files) {
    if (!f.type.startsWith('image/') && !f.type.startsWith('video/')) continue
    if (kept.length === SHARE_LIMIT || bytes + f.size > SHARE_MAX_BYTES) continue
    kept.push(f)
    bytes += f.size
  }
  return { files: kept, dropped: files.length - kept.length }
}

export function isFresh(batch: Pick<SharedBatch, 'createdAt'>, now: number): boolean {
  return now >= batch.createdAt && now - batch.createdAt < SHARE_TTL_MS
}

const DB = 'feedway-share'
const STORE = 'inbox'
const KEY = 'latest'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(request.error ?? new Error('indexedDB'))
    }
  })
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const request = work(tx.objectStore(STORE))
      tx.oncomplete = () => {
        resolve(request.result)
      }
      tx.onerror = () => {
        reject(tx.error ?? new Error('indexedDB'))
      }
      tx.onabort = () => {
        reject(tx.error ?? new Error('indexedDB'))
      }
    })
  } finally {
    db.close()
  }
}

export async function putShared(batch: SharedBatch): Promise<void> {
  await run('readwrite', (store) => store.put(batch, KEY))
}

/** The share waiting, if it is still fresh; an old one is thrown away. */
export async function readShared(now: number): Promise<SharedBatch | null> {
  const batch = (await run('readonly', (store) => store.get(KEY))) as SharedBatch | undefined
  if (!batch) return null
  if (isFresh(batch, now)) return batch
  await dropShared()
  return null
}

/** A share past its 30 minutes goes away even if nobody opens the page again. */
export async function dropStaleShared(now: number): Promise<void> {
  await readShared(now)
}

export async function dropShared(): Promise<void> {
  await run('readwrite', (store) => store.delete(KEY))
}
