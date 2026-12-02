import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

// The panel's answers compressed (plan 11 Task 7): nothing in front of the server compresses
// them (Tailscale's proxy passes them as they are), and on a slow phone the bytes of the page,
// of the translations and of the JSON delay the first paint. The static files are compressed at
// build time (nitro.compressPublicAssets); this is for what the server writes.

/** Under this size the headers cost more than they save. */
const MIN_BYTES = 1024
const TEXT =
  /^(text\/(?!event-stream)|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/

/** The encodings the browser takes, `q=0` excluded. */
function accepted(header: string | undefined): Set<string> {
  const out = new Set<string>()
  for (const part of (header ?? '').split(',')) {
    const [name = '', ...params] = part.trim().toLowerCase().split(';')
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
    if (name !== '' && (q === undefined || Number(q.slice(2)) > 0)) out.add(name)
  }
  return out
}

/**
 * The body compressed for this answer, or null to send it as it is: a body the handler wrote as
 * text or as a plain object (JSON), of a textual type, when the browser takes brotli or gzip and
 * nothing encoded it yet. Streams, files and event streams are never touched.
 */
export function compressBody(
  body: unknown,
  opts: {
    acceptEncoding?: string | undefined
    contentType?: string | undefined
    contentEncoding?: string | undefined
  },
): { body: Buffer; encoding: 'br' | 'gzip'; contentType: string } | null {
  if (opts.contentEncoding !== undefined && opts.contentEncoding !== '') return null
  let text: string
  let contentType = opts.contentType
  if (typeof body === 'string') text = body
  else if (
    body !== null &&
    typeof body === 'object' &&
    Object.getPrototypeOf(body) === Object.prototype
  ) {
    text = JSON.stringify(body)
    contentType ??= 'application/json'
  } else if (Array.isArray(body)) {
    text = JSON.stringify(body)
    contentType ??= 'application/json'
  } else return null
  if (contentType === undefined || !TEXT.test(contentType)) return null
  if (Buffer.byteLength(text) < MIN_BYTES) return null
  const encodings = accepted(opts.acceptEncoding)
  if (encodings.has('br'))
    return {
      // quality 4: most of the gain for little CPU, which the web container has half of
      body: brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }),
      encoding: 'br',
      contentType,
    }
  if (encodings.has('gzip')) return { body: gzipSync(text), encoding: 'gzip', contentType }
  return null
}
