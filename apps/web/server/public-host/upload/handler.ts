import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import {
  UPLOAD_LINK_PATH,
  openUploadPage,
  readUploadLinkLogo,
  receiveUploadLinkFile,
  uploadLinkTakes,
} from '@app/application'
import { DomainError } from '@app/domain'
import { newSha256 } from '@app/infrastructure'
import { ERROR_STATUS } from '../../utils/http-errors.js'
import type { Deps } from '../../utils/deps.js'
import { text } from '../respond.js'
import type { SharePage } from '../share/render.js'
import { renderUploadGone, renderUploadPage } from './render.js'
import {
  createLinkPieces,
  parsePieceRange,
  parseUploadId,
  type LinkPieces,
  type PieceRange,
} from './pieces.js'

// `/carica/*` on the public entry (plan 10 Task M5): the page of an upload link and the `PUT` of
// its files. The token is the only key, checked again at every request; whatever is not open
// answers the same «non più attivo».

export const UPLOAD_PREFIX = UPLOAD_LINK_PATH
const TOKEN = /^[A-Za-z0-9_-]{43}$/
/** A person sends a few dozen files; a script trying tokens is cut early. */
const PUT_LIMIT = { limit: 120, windowMs: 10 * 60_000 }
const PAGE_LIMIT = { limit: 300, windowMs: 10 * 60_000 }
/** The pieces after the first of a file sent in pieces: 20 files of 300 MB in 16 MiB pieces. */
const PIECE_LIMIT = { limit: 600, windowMs: 10 * 60_000 }

/** The files arriving in pieces (ADR 029), on the web's disk under MEDIA_UPLOAD_DIR. */
let pieces: { dir: string; store: LinkPieces } | null = null
function piecesIn(dir: string): LinkPieces {
  if (pieces?.dir !== dir) pieces = { dir, store: createLinkPieces(dir) }
  return pieces.store
}
/**
 * The links with a file arriving now (one web process): one at a time per link, as the page sends
 * them, so parallel requests cannot fill the disk before the link's count refuses them.
 */
const arriving = new Set<string>()

function html(res: ServerResponse, status: number, page: SharePage, head: boolean) {
  res.statusCode = status
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.setHeader('content-security-policy', page.csp)
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(page.html))
  res.end(head ? undefined : page.html)
}

function json(res: ServerResponse, status: number, body: unknown) {
  const out = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(out))
  // a refused body is not read: the connection closes after the answer
  if (!res.req.readableEnded) res.setHeader('connection', 'close')
  res.end(out)
}

function allow(res: ServerResponse, methods: string, head: boolean) {
  res.setHeader('allow', methods)
  text(res, 405, 'Method Not Allowed', head)
}

async function limited(deps: Deps, address: string | null, kind: 'put' | 'page' | 'piece') {
  const rule = kind === 'put' ? PUT_LIMIT : kind === 'piece' ? PIECE_LIMIT : PAGE_LIMIT
  const hit = await deps.rateLimiter.hit(
    `upload-link:${kind}:${address ?? 'unknown'}`,
    rule.limit,
    rule.windowMs,
  )
  return hit.allowed ? null : Math.max(1, Math.ceil(hit.retryAfterMs / 1000))
}

/** The page's name of the file, from `X-File-Name` (encoded); null when absent or broken. */
function nameOf(req: IncomingMessage): string | null {
  const raw = req.headers['x-file-name']
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1024) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

function lengthOf(req: IncomingMessage): number | null {
  const raw = req.headers['content-length']
  if (raw === undefined) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}

/** The answer to a request under `/carica/`. */
export async function serveUpload(
  req: IncomingMessage,
  res: ServerResponse,
  deps: Deps,
  input: { path: string; method: string; address: string | null },
): Promise<void> {
  const { method } = input
  const head = method === 'HEAD'
  res.setHeader('cross-origin-resource-policy', 'same-origin')
  const [token = '', ...rest] = input.path.slice(UPLOAD_PREFIX.length).split('/')
  const isPage = rest.length === 0 || (rest.length === 1 && rest[0] === '')
  const isFile = rest.length === 1 && rest[0] === 'file'
  const isLogo = rest.length === 1 && rest[0] === 'logo.webp'
  const media = deps.config.media
  if (isLogo) {
    await serveLogo(res, deps, { token, method, address: input.address })
    return
  }
  if (isPage) {
    if (method !== 'GET' && !head) {
      allow(res, 'GET, HEAD', head)
      return
    }
    const wait = await limited(deps, input.address, 'page')
    if (wait !== null) {
      res.setHeader('retry-after', String(wait))
      text(res, 429, 'Too Many Requests', head)
      return
    }
    // a malformed token answers as an unknown one, after the same lookup
    const view = await openUploadPage(
      {
        uow: deps.uow,
        clock: deps.clock,
        tokens: deps.tokens,
        limits: {
          maxImageBytes: media.maxImageBytes,
          maxVideoBytes: media.maxVideoBytes,
          workspaceMaxBytes: media.workspaceMaxBytes,
        },
      },
      TOKEN.test(token) ? token : '',
    )
    const paths = {
      base: `${UPLOAD_PREFIX}${token}`,
      origin: deps.config.publicUrl?.origin ?? '',
    }
    if (!view) html(res, 404, renderUploadGone(), head)
    else html(res, 200, renderUploadPage(view, paths), head)
    return
  }
  if (!isFile) {
    text(res, 404, 'Not Found', head)
    return
  }
  if (method !== 'PUT') {
    allow(res, 'PUT', head)
    return
  }
  const range = parsePieceRange(req.headers['content-range'])
  if (range === 'invalid') {
    json(res, 400, {
      code: 'VALIDATION',
      message: 'Content-Range deve essere «bytes inizio-fine/totale», con pezzi fino a 64 MiB.',
    })
    return
  }
  // a piece after the first counts in its own, larger budget
  const wait = await limited(deps, input.address, range && range.start > 0 ? 'piece' : 'put')
  if (wait !== null) {
    res.setHeader('retry-after', String(wait))
    json(res, 429, {
      code: 'RATE_LIMITED',
      message: 'Troppi caricamenti da qui: riprova tra qualche minuto.',
      retryAfterSeconds: wait,
    })
    return
  }
  if (arriving.has(token)) {
    res.setHeader('retry-after', '5')
    json(res, 429, {
      code: 'RATE_LIMITED',
      message: 'Un file alla volta: aspetta che finisca quello in corso.',
      retryAfterSeconds: 5,
    })
    return
  }
  arriving.add(token)
  let piece: { path: string; startedAt: Date; done: () => Promise<void> } | null = null
  try {
    if (range) {
      piece = await receivePiece(req, res, deps, token, range)
      if (!piece) return
    }
    const received = await receiveUploadLinkFile(
      {
        uow: deps.uow,
        clock: deps.clock,
        ids: deps.ids,
        storage: deps.storage,
        queue: deps.queue,
        logger: deps.logger,
        sha256: newSha256,
        tokens: deps.tokens,
        rateLimiter: deps.rateLimiter,
        limits: {
          maxImageBytes: media.maxImageBytes,
          maxVideoBytes: media.maxVideoBytes,
          workspaceMaxBytes: media.workspaceMaxBytes,
        },
      },
      TOKEN.test(token) ? token : '',
      piece
        ? {
            name: nameOf(req),
            contentLength: range?.total ?? null,
            body: createReadStream(piece.path),
            startedAt: piece.startedAt,
          }
        : { name: nameOf(req), contentLength: lengthOf(req), body: req },
    )
    json(res, 201, {
      mediaId: received.mediaId,
      name: received.name,
      received: received.received,
      maxFiles: received.maxFiles,
      message: 'File caricato: torna nella chat per usarlo.',
    })
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    json(res, ERROR_STATUS[error.code], {
      code: error.code,
      message: error.message,
      ...(typeof error.details?.['limit'] === 'number' && { limit: error.details['limit'] }),
    })
  } finally {
    arriving.delete(token)
    await piece?.done()
  }
}

/**
 * The agency's logo for the preview of the link in a chat (prova 0.20.0, punto 12), checked as
 * the page is; 404 for a link that is not open or an agency without a logo.
 */
async function serveLogo(
  res: ServerResponse,
  deps: Deps,
  input: { token: string; method: string; address: string | null },
): Promise<void> {
  const head = input.method === 'HEAD'
  if (input.method !== 'GET' && !head) {
    allow(res, 'GET, HEAD', head)
    return
  }
  const wait = await limited(deps, input.address, 'page')
  if (wait !== null) {
    res.setHeader('retry-after', String(wait))
    text(res, 429, 'Too Many Requests', head)
    return
  }
  const logo = await readUploadLinkLogo(
    { uow: deps.uow, clock: deps.clock, tokens: deps.tokens, storage: deps.storage },
    TOKEN.test(input.token) ? input.token : '',
  )
  if (!logo) {
    text(res, 404, 'Not Found', head)
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', 'image/webp')
  res.setHeader('cache-control', 'private, no-cache')
  res.setHeader('etag', `"${logo.hash}"`)
  res.setHeader('content-length', logo.object.size)
  const body = logo.object.body as AsyncIterable<Uint8Array> & { destroy?: () => void }
  if (head) {
    body.destroy?.()
    res.end()
    return
  }
  await pipeline(Readable.from(body), res)
}

/**
 * One piece of a file sent in pieces: null when the answer is already given (a piece that is
 * not the last, or refused); the whole file on disk when this was the last.
 */
async function receivePiece(
  req: IncomingMessage,
  res: ServerResponse,
  deps: Deps,
  token: string,
  range: PieceRange,
): Promise<{ path: string; startedAt: Date; done: () => Promise<void> } | null> {
  const length = lengthOf(req)
  if (length !== range.end - range.start + 1) {
    json(res, 400, { code: 'VALIDATION', message: 'Content-Length non è quello del pezzo.' })
    return null
  }
  const media = deps.config.media
  const limits = {
    maxImageBytes: media.maxImageBytes,
    maxVideoBytes: media.maxVideoBytes,
    workspaceMaxBytes: media.workspaceMaxBytes,
  }
  const store = piecesIn(join(media.uploadDir, 'link-pieces'))
  const uploadId = parseUploadId(req.headers['x-upload-id'])
  const outcome = await store.receive(
    TOKEN.test(token) ? token : '',
    uploadId,
    range,
    req,
    async (total) => {
      const takes = await uploadLinkTakes(
        { uow: deps.uow, clock: deps.clock, tokens: deps.tokens, limits },
        TOKEN.test(token) ? token : '',
        total,
      )
      return takes === 'yes' ? null : takes
    },
  )
  switch (outcome.kind) {
    case 'complete':
      return outcome
    case 'partial':
      json(res, 202, { received: outcome.received })
      return null
    case 'out_of_order':
      json(res, 409, {
        code: 'CONFLICT',
        message: 'Non è il pezzo atteso: riprendi dal byte indicato.',
        received: outcome.received,
      })
      return null
    case 'wrong_length':
      json(res, 400, { code: 'VALIDATION', message: 'Il pezzo non ha la lunghezza dichiarata.' })
      return null
    case 'in_use':
      json(res, 429, {
        code: 'RATE_LIMITED',
        message: 'Un altro file sta arrivando su questo link: riprova quando ha finito.',
      })
      return null
    case 'busy':
      res.setHeader('retry-after', '60')
      json(res, 503, {
        code: 'RATE_LIMITED',
        message: 'Troppi file grandi in arrivo: riprova tra qualche minuto.',
        retryAfterSeconds: 60,
      })
      return null
    case 'refused': {
      const max = Math.max(media.maxImageBytes, media.maxVideoBytes)
      if (outcome.reason === 'too_large')
        json(res, 413, {
          code: 'FILE_TOO_LARGE',
          message: `Il file può pesare al massimo ${String(Math.floor(max / 1_000_000))} MB`,
          limit: max,
        })
      else if (outcome.reason === 'not_declared')
        json(res, 422, { code: 'VALIDATION', message: 'Il file non ha il peso dichiarato' })
      else if (outcome.reason === 'no_room_organization' || outcome.reason === 'no_room_workspace')
        json(res, 409, {
          code: 'LIMIT_REACHED',
          message:
            outcome.reason === 'no_room_organization'
              ? 'L’agenzia ha finito lo spazio per i file'
              : 'Il cliente ha finito lo spazio per i file',
        })
      else
        json(res, 404, {
          code: 'NOT_FOUND',
          message: 'Questo link di caricamento non è più attivo',
        })
      return null
    }
  }
}
