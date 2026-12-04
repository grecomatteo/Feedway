import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm, truncate } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/**
 * A file of an upload link sent in pieces (ADR 029): Cloudflare refuses a request above 100 MB,
 * and a video may be 300. The page (and the agent's command) sends each piece with
 * `Content-Range: bytes <start>-<end>/<total>`, in order; the pieces are appended to one file on
 * the web's disk, outside the storage keys, and the whole file goes to the library when the last
 * arrives, with the same checks as a file sent at once. Kept in memory: one web process serves
 * the entry, and after a restart a file starts again from its first piece.
 */
export interface PieceRange {
  start: number
  end: number
  total: number
}

/** The largest piece taken: well under Cloudflare's 100 MB. */
export const PIECE_MAX_BYTES = 64 * 1024 * 1024

const UPLOAD_ID = /^[A-Za-z0-9-]{8,64}$/

/** The sender's id of a file in pieces; '' without a usable header (a sender of its own). */
export function parseUploadId(header: string | string[] | undefined): string {
  return typeof header === 'string' && UPLOAD_ID.test(header) ? header : ''
}

const RANGE = /^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15})$/

/** The range of a piece; null without the header; 'invalid' when it says nothing usable. */
export function parsePieceRange(
  header: string | string[] | undefined,
): PieceRange | null | 'invalid' {
  if (header === undefined) return null
  if (Array.isArray(header)) return 'invalid'
  const match = RANGE.exec(header.trim())
  if (!match) return 'invalid'
  const [start, end, total] = [match[1], match[2], match[3]].map(Number) as [number, number, number]
  if (start > end || end >= total || end - start + 1 > PIECE_MAX_BYTES) return 'invalid'
  return { start, end, total }
}

export type PieceOutcome =
  /** more pieces to come; `received` bytes so far */
  | { kind: 'partial'; received: number }
  /** the whole file is on disk: read it from `path`, then `done()` */
  | { kind: 'complete'; path: string; startedAt: Date; done: () => Promise<void> }
  /** not the piece expected: the next one starts at `received` */
  | { kind: 'out_of_order'; received: number }
  /** the body was not the length its range says */
  | { kind: 'wrong_length' }
  /** too many bytes in pieces on the disk already */
  | { kind: 'busy' }
  /** another upload (another person or tab) is sending a file to this link now */
  | { kind: 'in_use' }
  /** the link does not take this file (asked at the first piece) */
  | { kind: 'refused'; reason: string }

interface Arriving {
  /** the sender's `X-Upload-Id`: one file at a time per link, and only its sender continues it */
  id: string
  path: string
  total: number
  received: number
  startedAt: number
  touchedAt: number
}

export interface LinkPiecesOptions {
  /** bytes of all the files arriving in pieces at once, on the web's disk */
  maxBytes: number
  /** a file untouched this long is thrown away */
  idleMs: number
  /** a file still arriving after this long is thrown away */
  maxAgeMs: number
  now: () => number
}

const DEFAULTS: LinkPiecesOptions = {
  maxBytes: 2_000_000_000,
  idleMs: 30 * 60_000,
  maxAgeMs: 2 * 60 * 60_000,
  now: () => Date.now(),
}

/** Counts the bytes and stops past `limit`. */
function counter(limit: number) {
  let bytes = 0
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length
      if (bytes > limit) callback(new Error('piece too long'))
      else callback(null, chunk)
    },
  })
  return { stream, bytes: () => bytes }
}

export function createLinkPieces(dir: string, options: Partial<LinkPiecesOptions> = {}) {
  const o = { ...DEFAULTS, ...options }
  const arriving = new Map<string, Arriving>()
  let cleared: Promise<void> | null = null
  // files given up on go even when no other upload comes to sweep them
  const timer = setInterval(() => void sweep(o.now()).catch(() => undefined), o.idleMs / 6)
  timer.unref()

  /** Whatever a previous process left, and the files given up on. */
  async function sweep(now: number) {
    cleared ??= rm(dir, { recursive: true, force: true })
    await cleared
    await mkdir(dir, { recursive: true, mode: 0o700 })
    for (const [key, file] of arriving)
      if (file.touchedAt + o.idleMs <= now || file.startedAt + o.maxAgeMs <= now) {
        arriving.delete(key)
        await rm(file.path, { force: true })
      }
  }

  return {
    /**
     * One piece of the link's file. `takes` is asked at the first piece only: whether the link
     * would take a file of that size now. The token never reaches the disk: the file is named
     * by its hash.
     */
    async receive(
      token: string,
      uploadId: string,
      range: PieceRange,
      body: AsyncIterable<Uint8Array>,
      takes: (total: number) => Promise<string | null>,
    ): Promise<PieceOutcome> {
      const now = o.now()
      await sweep(now)
      const key = createHash('sha256').update(token).digest('hex')
      let file = arriving.get(key)
      // a file still arriving from someone else: never reset or mixed with this one
      if (file && file.id !== uploadId) return { kind: 'in_use' }
      if (range.start === 0) {
        // a new file, or the same again from the start
        if (file) {
          arriving.delete(key)
          await rm(file.path, { force: true })
        }
        let held = 0
        for (const other of arriving.values()) held += other.total
        if (held + range.total > o.maxBytes) return { kind: 'busy' }
        // held before asking the link, so first pieces arriving together cannot pass maxBytes
        const reserved: Arriving = {
          id: uploadId,
          path: join(dir, key),
          total: range.total,
          received: 0,
          startedAt: now,
          touchedAt: now,
        }
        arriving.set(key, reserved)
        const refused = await takes(range.total).catch((error: unknown) => {
          arriving.delete(key)
          throw error
        })
        if (refused !== null) {
          arriving.delete(key)
          return { kind: 'refused', reason: refused }
        }
        file = reserved
        await rm(file.path, { force: true })
      }
      if (file?.total !== range.total || range.start !== file.received)
        return {
          kind: 'out_of_order',
          received: file?.total === range.total ? file.received : 0,
        }
      const length = range.end - range.start + 1
      const count = counter(length)
      try {
        await pipeline(
          body,
          count.stream,
          createWriteStream(file.path, { flags: 'a', mode: 0o600 }),
        )
      } catch (error) {
        // what arrived of this piece goes: the next try sends it again whole
        await truncate(file.path, file.received).catch(() => undefined)
        if (count.bytes() > length) return { kind: 'wrong_length' }
        throw error
      }
      if (count.bytes() !== length) {
        await truncate(file.path, file.received)
        return { kind: 'wrong_length' }
      }
      file.received += length
      file.touchedAt = o.now()
      if (file.received < file.total) return { kind: 'partial', received: file.received }
      arriving.delete(key)
      const path = file.path
      return {
        kind: 'complete',
        path,
        startedAt: new Date(file.startedAt),
        done: () => rm(path, { force: true }),
      }
    },
  }
}

export type LinkPieces = ReturnType<typeof createLinkPieces>
