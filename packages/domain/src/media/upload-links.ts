import { isUploadDeclaredType, type UploadDeclaredType } from './upload.js'

// The ways an agent brings files into a client's library (spec agenti e MCP §6.3, plan 10 Task
// M5): a page the person opens from the chat, an address for one `PUT`, a download from an
// address on the internet. Each is a row of `upload_links` with what arrived.

export const UPLOAD_LINK_KINDS = ['page', 'put', 'url'] as const
export type UploadLinkKind = (typeof UPLOAD_LINK_KINDS)[number]

/** How long each kind stays open: a page 30 minutes, a `PUT` 15, a download its own run. */
export const UPLOAD_LINK_TTL_MS: Readonly<Record<UploadLinkKind, number>> = {
  page: 30 * 60_000,
  put: 15 * 60_000,
  url: 30 * 60_000,
}

/**
 * A page asked from the panel, «Chiedi file al cliente» (2.2.7): the client opens it when they
 * can, so it stays open three days instead of the half hour of a chat.
 */
export const PANEL_UPLOAD_LINK_TTL_MS = 3 * 24 * 60 * 60_000

/** Files a page takes at most; a `PUT` or a download is one file. */
export const UPLOAD_PAGE_MAX_FILES = 20

/** What an agent declares before a `PUT`: the request must carry the same. */
export interface DeclaredUpload {
  name: string
  type: UploadDeclaredType
  sizeBytes: number
}

export type UploadLinkState = 'open' | 'expired' | 'full'

/** Whether a link still takes a file now. */
export function uploadLinkState(
  link: { expiresAt: Date; maxFiles: number; mediaIds: readonly string[]; usedAt: Date | null },
  now: Date,
): UploadLinkState {
  if (link.expiresAt.getTime() <= now.getTime()) return 'expired'
  if (link.usedAt !== null || link.mediaIds.length >= link.maxFiles) return 'full'
  return 'open'
}

/** The declaration of a `PUT` read back from the row; null if it is not one. */
export function readDeclaredUpload(value: unknown): DeclaredUpload | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, type, sizeBytes } = value as Record<string, unknown>
  if (typeof name !== 'string' || typeof type !== 'string' || !isUploadDeclaredType(type))
    return null
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1)
    return null
  return { name, type, sizeBytes }
}

/** How long a download from an address may take, body included: a video of 1 GB on a slow line. */
export const URL_IMPORT_TIMEOUT_MS = 10 * 60_000

/** The longest address taken: the temporary ones of ChatGPT carry a signature. */
export const URL_IMPORT_MAX_LENGTH = 4096

/**
 * The address to download from, or null if it is not one Feedway downloads (https only, no
 * credentials). A shared Google Drive or Dropbox page becomes its file's download address, so the
 * person can paste the link they have.
 */
export function directDownloadUrl(raw: string): URL | null {
  if (raw.length > URL_IMPORT_MAX_LENGTH) return null
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null
  if (url.hostname === 'drive.google.com') {
    const file = /^\/file\/d\/([\w-]+)/.exec(url.pathname)?.[1]
    if (file) return new URL(`https://drive.google.com/uc?export=download&id=${file}`)
  }
  if (url.hostname === 'www.dropbox.com' || url.hostname === 'dropbox.com')
    url.searchParams.set('dl', '1')
  return url
}
