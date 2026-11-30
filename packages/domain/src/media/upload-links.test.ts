import { expect, test } from 'vitest'
import {
  directDownloadUrl,
  readDeclaredUpload,
  uploadLinkState,
  UPLOAD_LINK_TTL_MS,
} from './upload-links.js'

const now = new Date('2026-12-01T10:00:00Z')
const later = new Date(now.getTime() + 60_000)

test('a link is open until it expires, is used or has all its files', () => {
  const link = { expiresAt: later, maxFiles: 2, mediaIds: ['a'], usedAt: null }
  expect(uploadLinkState(link, now)).toBe('open')
  expect(uploadLinkState({ ...link, mediaIds: ['a', 'b'] }, now)).toBe('full')
  expect(uploadLinkState({ ...link, usedAt: now }, now)).toBe('full')
  expect(uploadLinkState({ ...link, expiresAt: now }, now)).toBe('expired')
  expect(UPLOAD_LINK_TTL_MS.put).toBe(15 * 60_000)
  expect(UPLOAD_LINK_TTL_MS.page).toBe(30 * 60_000)
})

test('the declaration of a PUT is read back only when whole', () => {
  const ok = { name: 'a.jpg', type: 'image/jpeg', sizeBytes: 10 }
  expect(readDeclaredUpload(ok)).toEqual(ok)
  expect(readDeclaredUpload({ ...ok, type: 'text/html' })).toBeNull()
  expect(readDeclaredUpload({ ...ok, sizeBytes: 0 })).toBeNull()
  expect(readDeclaredUpload({ ...ok, sizeBytes: 1.5 })).toBeNull()
  expect(readDeclaredUpload(null)).toBeNull()
})

test('only https addresses without credentials are downloaded', () => {
  expect(directDownloadUrl('https://example.com/a.jpg')?.href).toBe('https://example.com/a.jpg')
  expect(directDownloadUrl('http://example.com/a.jpg')).toBeNull()
  expect(directDownloadUrl('https://u:p@example.com/a.jpg')).toBeNull()
  expect(directDownloadUrl('ftp://example.com/a.jpg')).toBeNull()
  expect(directDownloadUrl('javascript:alert(1)')).toBeNull()
  expect(directDownloadUrl('not a url')).toBeNull()
  expect(directDownloadUrl(`https://example.com/${'a'.repeat(5000)}`)).toBeNull()
})

test('a shared Drive or Dropbox page becomes the file’s download', () => {
  expect(directDownloadUrl('https://drive.google.com/file/d/1AbC-d_9/view?usp=sharing')?.href).toBe(
    'https://drive.google.com/uc?export=download&id=1AbC-d_9',
  )
  expect(directDownloadUrl('https://www.dropbox.com/s/xyz/foto.jpg?dl=0')?.href).toBe(
    'https://www.dropbox.com/s/xyz/foto.jpg?dl=1',
  )
})
