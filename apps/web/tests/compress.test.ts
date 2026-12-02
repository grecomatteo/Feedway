import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { compressBody } from '../server/utils/compress.js'

// The panel's answers are sent compressed (plan 11 Task 7): nothing in front of the server
// compresses them (Tailscale's proxy passes them as they are), and on a slow phone the bytes
// of the page, the translations and the JSON delay the first paint.

const page = `<!doctype html><html><body>${'<p>Forno Luce</p>'.repeat(200)}</body></html>`
const json = { posts: Array.from({ length: 100 }, (_, i) => ({ id: i, text: 'Il pane' })) }

test('a page goes with brotli when the browser takes it, gzip otherwise', () => {
  const br = compressBody(page, { acceptEncoding: 'gzip, deflate, br', contentType: 'text/html' })
  expect(br?.encoding).toBe('br')
  expect(brotliDecompressSync(br?.body ?? Buffer.alloc(0)).toString()).toBe(page)
  const gz = compressBody(page, { acceptEncoding: 'gzip', contentType: 'text/html; charset=utf-8' })
  expect(gz?.encoding).toBe('gzip')
  expect(gunzipSync(gz?.body ?? Buffer.alloc(0)).toString()).toBe(page)
})

test('a JSON answer goes compressed as JSON', () => {
  const r = compressBody(json, { acceptEncoding: 'br', contentType: undefined })
  expect(r?.contentType).toBe('application/json')
  expect(JSON.parse(brotliDecompressSync(r?.body ?? Buffer.alloc(0)).toString())).toEqual(json)
})

test('left as it is: small, already encoded, not asked, a stream, binary, or an event stream', () => {
  const opts = { acceptEncoding: 'br, gzip', contentType: 'text/html' }
  expect(compressBody('<p>ok</p>', opts)).toBeNull()
  expect(compressBody(page, { ...opts, contentEncoding: 'br' })).toBeNull()
  expect(compressBody(page, { ...opts, acceptEncoding: undefined })).toBeNull()
  expect(compressBody(page, { ...opts, acceptEncoding: 'identity' })).toBeNull()
  expect(compressBody(page, { ...opts, acceptEncoding: 'br;q=0, gzip;q=0' })).toBeNull()
  expect(compressBody(Buffer.from(page), opts)).toBeNull()
  expect(compressBody(new ReadableStream(), opts)).toBeNull()
  expect(compressBody(page, { ...opts, contentType: 'text/event-stream' })).toBeNull()
  expect(compressBody(page, { ...opts, contentType: 'image/svg+xml' })).not.toBeNull()
  expect(compressBody(page, { ...opts, contentType: 'image/jpeg' })).toBeNull()
})
