import type { IncomingMessage, ServerResponse } from 'node:http'
import { UPLOAD_LINK_PATH, openUploadPage, receiveUploadLinkFile } from '@app/application'
import { DomainError } from '@app/domain'
import { clientIp, newSha256 } from '@app/infrastructure'
import { ERROR_STATUS } from '../../utils/http-errors.js'
import type { Deps } from '../../utils/deps.js'
import { text } from '../respond.js'
import type { SharePage } from '../share/render.js'
import { renderUploadGone, renderUploadPage } from './render.js'

// `/carica/*` on the public entry (plan 10 Task M5): the page of an upload link and the `PUT` of
// its files. The token is the only key, checked again at every request; whatever is not open
// answers the same «non più attivo».

export const UPLOAD_PREFIX = UPLOAD_LINK_PATH
const TOKEN = /^[A-Za-z0-9_-]{43}$/
/** A person sends a few dozen files; a script trying tokens is cut early. */
const PUT_LIMIT = { limit: 120, windowMs: 10 * 60_000 }
const PAGE_LIMIT = { limit: 300, windowMs: 10 * 60_000 }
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

function addressOf(req: IncomingMessage): string {
  return (
    clientIp(
      new Headers(
        Object.entries(req.headers).flatMap(([k, v]) =>
          typeof v === 'string' ? [[k, v] as [string, string]] : [],
        ),
      ),
      req.socket.remoteAddress,
    ) ?? 'unknown'
  )
}

async function limited(deps: Deps, req: IncomingMessage, kind: 'put' | 'page') {
  const rule = kind === 'put' ? PUT_LIMIT : PAGE_LIMIT
  const hit = await deps.rateLimiter.hit(
    `upload-link:${kind}:${addressOf(req)}`,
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
  input: { path: string; method: string },
): Promise<void> {
  const { method } = input
  const head = method === 'HEAD'
  res.setHeader('cross-origin-resource-policy', 'same-origin')
  const [token = '', ...rest] = input.path.slice(UPLOAD_PREFIX.length).split('/')
  const isPage = rest.length === 0 || (rest.length === 1 && rest[0] === '')
  const isFile = rest.length === 1 && rest[0] === 'file'
  const media = deps.config.media
  if (isPage) {
    if (method !== 'GET' && !head) {
      allow(res, 'GET, HEAD', head)
      return
    }
    const wait = await limited(deps, req, 'page')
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
    if (!view) html(res, 404, renderUploadGone(), head)
    else html(res, 200, renderUploadPage(view), head)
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
  const wait = await limited(deps, req, 'put')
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
  try {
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
      { name: nameOf(req), contentLength: lengthOf(req), body: req },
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
  }
}
