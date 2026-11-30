import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { MediaFile } from '@app/application'

// The answers of the public entry, shared by `/m/*` and `/share/*`.

export function text(res: ServerResponse, status: number, body: string, head: boolean) {
  res.statusCode = status
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(head ? undefined : body)
}

/**
 * A stored file stays open until its body is read or abandoned. A stream is destroyed: the
 * `return` of an iterator that never started would not close it.
 */
export function release(file: MediaFile) {
  const body = file.object.body as AsyncIterable<Uint8Array> & { destroy?: () => void }
  if (typeof body.destroy === 'function') body.destroy()
  else void body[Symbol.asyncIterator]().return?.()
}

export async function sendMedia(
  req: IncomingMessage,
  res: ServerResponse,
  file: MediaFile,
  head: boolean,
  // short, so a deleted file is soon gone also behind a CDN (spec §16.1)
  cacheControl = 'public, max-age=3600',
): Promise<void> {
  res.setHeader('content-type', file.contentType)
  res.setHeader('accept-ranges', 'bytes')
  res.setHeader('cache-control', cacheControl)
  const tag = `"${file.etag}"`
  res.setHeader('etag', tag)
  const asked = req.headers['if-none-match'] ?? ''
  if (asked.split(',').some((t) => t.trim().replace(/^W\//, '') === tag)) {
    release(file)
    res.statusCode = 304
    res.end()
    return
  }
  let length = file.object.size
  if (file.kind === 'part') {
    const { range, size } = file.object
    if (range === null) {
      release(file)
      res.statusCode = 416
      res.setHeader('content-range', `bytes */${String(size)}`)
      res.end()
      return
    }
    res.statusCode = 206
    res.setHeader(
      'content-range',
      `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`,
    )
    length = range.end - range.start + 1
  } else res.statusCode = 200
  res.setHeader('content-length', length)
  if (head) {
    release(file)
    res.end()
    return
  }
  await pipeline(Readable.from(file.object.body), res)
}
