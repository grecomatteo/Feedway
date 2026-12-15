import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  SHARE_SESSION_MS,
  checkShareAccess,
  getClientView,
  getClientViewPost,
  readShareFile,
  readShareInsightsThumbnail,
  readShareLogo,
  recordShareView,
  resolveShareToken,
  unlockShareLink,
} from '@app/application'
import type { ResolvedShareLink } from '@app/application'
import { parseByteRange } from '../../utils/byte-range.js'
import type { Deps } from '../../utils/deps.js'
import { sendMedia, text } from '../respond.js'
import { FEEDWAY_ICON_PNG, FEEDWAY_MARK_SVG } from './feedway-mark.js'
import { renderClientCalendar, renderClientPost, renderGone, renderPasswordForm } from './render.js'
import type { SharePage } from './render.js'

// `/share/*` on the public entry (plan 10 Task 5, P1–P3, ADR 024): the client's page, its
// password, its files and logos, always under the token of the link and checked again at every
// request. Whatever is not active answers the same «non più attivo» page, 404.

export const SHARE_PREFIX = '/share/'
const COOKIE = 'fw_share'
/** A form with a password of at most 128 characters is far below this. */
const FORM_MAX_BYTES = 2048
/** What is read of a body too long before the connection is dropped. */
const DRAIN_MAX_BYTES = 65_536
const FILE = /^([0-9a-f-]{36})\.(jpg|mp4)$/
/** The thumbnail of a best post among the statistics (plan 12b). */
const THUMB = /^([0-9a-f-]{36})\.webp$/
const LOGOS = { 'agenzia.webp': 'agency', 'cliente.webp': 'client' } as const
/**
 * Reads at once: a page asks for its thumbnails together, so they wait their turn instead of
 * failing; past the queue the entry answers 503, as `/m/*` does.
 */
const RUNNING_MAX = 6
const WAITING_MAX = 100

let running = 0
const waiting: (() => void)[] = []

async function inTurn<T>(work: () => Promise<T>): Promise<T | 'busy'> {
  if (running >= RUNNING_MAX) {
    if (waiting.length >= WAITING_MAX) return 'busy'
    await new Promise<void>((resolve) => waiting.push(resolve))
  }
  running += 1
  try {
    return await work()
  } finally {
    running -= 1
    waiting.shift()?.()
  }
}

function html(res: ServerResponse, status: number, page: SharePage, head: boolean) {
  const body = page.html
  res.statusCode = status
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.setHeader('content-security-policy', page.csp)
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(head ? undefined : body)
}

const gone = (res: ServerResponse, head: boolean) => {
  html(res, 404, renderGone(), head)
}

function seeOther(res: ServerResponse, location: string) {
  res.statusCode = 303
  res.setHeader('location', location)
  res.setHeader('cache-control', 'no-store')
  res.end()
}

function cookieOf(req: IncomingMessage): string | null {
  const header = req.headers.cookie ?? ''
  for (const part of header.split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (name === COOKIE) return value.join('=')
  }
  return null
}

/** The `password` of a urlencoded form; null when the body is too long or not a form. */
async function passwordOf(req: IncomingMessage): Promise<string | null> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    // a body too long is read to its end, so the 400 reaches the client; past a limit the
    // connection is simply dropped
    if (size > DRAIN_MAX_BYTES) return null
    if (size <= FORM_MAX_BYTES) chunks.push(chunk)
  }
  if (size > FORM_MAX_BYTES) return null
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('password') ?? ''
}

function allow(res: ServerResponse, methods: string, head: boolean) {
  res.setHeader('allow', methods)
  text(res, 405, 'Method Not Allowed', head)
}

/** Feedway's own files under `/share/_/`, the same for every link. */
const FEEDWAY_FILES: Record<string, { type: string; body: string | Buffer } | undefined> = {
  'feedway.svg': { type: 'image/svg+xml', body: FEEDWAY_MARK_SVG },
  'feedway.png': { type: 'image/png', body: FEEDWAY_ICON_PNG },
}

/** The answer to a request under `/share/`. */
export async function serveShare(
  req: IncomingMessage,
  res: ServerResponse,
  deps: Deps,
  input: { path: string; method: string; secure: boolean; address: string | null },
): Promise<void> {
  const { method } = input
  const head = method === 'HEAD'
  const reading = method === 'GET' || head
  // the files of a link are not for other sites to embed
  res.setHeader('cross-origin-resource-policy', 'same-origin')
  const [token = '', ...rest] = input.path.slice(SHARE_PREFIX.length).split('/')
  if (token === '_') {
    // the mark of the footer, and the icon of a link's preview in a chat (prova 0.20.0, punto 12)
    const own = FEEDWAY_FILES[rest.join('/')]
    if (!own) {
      text(res, 404, 'Not Found', head)
      return
    }
    if (!reading) {
      allow(res, 'GET, HEAD', head)
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', own.type)
    res.setHeader('cache-control', 'public, max-age=86400')
    res.setHeader('content-length', Buffer.byteLength(own.body))
    res.end(head ? undefined : own.body)
    return
  }
  const isPage = rest.length === 0 || (rest.length === 1 && rest[0] === '')
  if (!reading && !(isPage && method === 'POST')) {
    allow(res, isPage ? 'GET, HEAD, POST' : 'GET, HEAD', head)
    return
  }
  const base = `${SHARE_PREFIX}${encodeURIComponent(token)}`
  const paths = { base, origin: deps.config.publicUrl?.origin ?? '' }
  // the form is read before the turn: a slow body must not hold a place meant for the database
  const password = isPage && method === 'POST' ? await passwordOf(req) : undefined
  if (password === null) {
    text(res, 400, 'Bad Request', false)
    return
  }
  // the turn covers the reads; a file or a logo streams after it, at the client's own pace
  const done = await inTurn(async (): Promise<(() => Promise<void>) | undefined> => {
    const link = await resolveShareToken(deps, token)
    if (!link || link.state !== 'active') {
      if (isPage || rest[0] === 'post') gone(res, head)
      else text(res, 404, 'Not Found', head)
      return
    }
    if (password !== undefined) {
      await unlock(req, res, deps, link, {
        password,
        base,
        secure: input.secure,
        address: input.address,
      })
      return
    }
    const access = await checkShareAccess(deps, link, cookieOf(req))
    if (isPage) {
      if (access === 'gone') {
        gone(res, head)
        return
      }
      if (access === 'locked') {
        html(res, 200, renderPasswordForm(paths, null), head)
        return
      }
      // `?statistiche=mese`: the statistics of the month before (plan 12b S4)
      const month =
        new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('statistiche') === 'mese'
      const view = await getClientView(deps, link, month ? 'last_month' : 'last_28')
      if (!view) {
        gone(res, head)
        return
      }
      if (!head) await recordShareView(deps, link)
      html(res, 200, renderClientCalendar(view, paths), head)
      return
    }
    if (rest[0] === 'post' && rest.length === 2) {
      if (access === 'gone') {
        gone(res, head)
        return
      }
      if (access === 'locked') {
        seeOther(res, base)
        return
      }
      const found = await getClientViewPost(deps, link, rest[1] ?? '')
      if (!found) {
        seeOther(res, base)
        return
      }
      html(res, 200, renderClientPost(found.view, found.post, paths), head)
      return
    }
    if (access !== 'open') {
      text(res, 404, 'Not Found', head)
      return
    }
    if (rest[0] === 'f' && rest.length === 2) {
      const match = FILE.exec(rest[1] ?? '')
      const header = req.headers.range
      const file =
        match &&
        (await readShareFile(deps, link, {
          mediaId: match[1] ?? '',
          ext: match[2] === 'mp4' ? 'mp4' : 'jpg',
          range: parseByteRange(Array.isArray(header) ? undefined : header),
        }))
      if (!file) {
        text(res, 404, 'Not Found', head)
        return
      }
      // checked again at every request: a revoked link closes its pictures at once (P2)
      return () => sendMedia(req, res, file, head, 'private, no-cache')
    }
    if (rest[0] === 'insights' && rest.length === 2) {
      const match = THUMB.exec(rest[1] ?? '')
      const thumb = match && (await readShareInsightsThumbnail(deps, link, match[1] ?? ''))
      if (!thumb) {
        text(res, 404, 'Not Found', head)
        return
      }
      res.statusCode = 200
      res.setHeader('content-type', 'image/webp')
      res.setHeader('cache-control', 'private, no-cache')
      res.setHeader('content-length', thumb.size)
      if (head) {
        const body = thumb.body as AsyncIterable<Uint8Array> & { destroy?: () => void }
        body.destroy?.()
        res.end()
        return
      }
      return () => pipeline(Readable.from(thumb.body), res)
    }
    const which =
      rest[0] === 'logo' && rest.length === 2 ? LOGOS[rest[1] as keyof typeof LOGOS] : undefined
    if (which) {
      const logo = await readShareLogo(deps, link, which)
      if (!logo) {
        text(res, 404, 'Not Found', head)
        return
      }
      res.statusCode = 200
      res.setHeader('content-type', 'image/webp')
      res.setHeader('cache-control', 'private, no-cache')
      res.setHeader('etag', `"${logo.hash}"`)
      res.setHeader('content-length', logo.object.size)
      if (head) {
        const body = logo.object.body as AsyncIterable<Uint8Array> & { destroy?: () => void }
        body.destroy?.()
        res.end()
        return
      }
      return () => pipeline(Readable.from(logo.object.body), res)
    }
    text(res, 404, 'Not Found', head)
  })
  if (done === 'busy') {
    res.setHeader('retry-after', '5')
    text(res, 503, 'Service Unavailable', head)
    return
  }
  if (done) await done()
}

async function unlock(
  req: IncomingMessage,
  res: ServerResponse,
  deps: Deps,
  link: ResolvedShareLink,
  input: { password: string; base: string; secure: boolean; address: string | null },
): Promise<void> {
  const { password, address } = input
  const result = await unlockShareLink(deps, link, { password, address })
  const paths = { base: input.base, origin: deps.config.publicUrl?.origin ?? '' }
  if (result.kind === 'gone') {
    gone(res, false)
    return
  }
  if (result.kind === 'limited') {
    res.setHeader('retry-after', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))))
    html(res, 429, renderPasswordForm(paths, 'limited'), false)
    return
  }
  if (result.kind === 'wrong') {
    html(res, 401, renderPasswordForm(paths, 'wrong'), false)
    return
  }
  if (result.cookie !== null) {
    const attributes = [
      `${COOKIE}=${result.cookie}`,
      `Path=${input.base}`,
      `Max-Age=${String(Math.floor(SHARE_SESSION_MS / 1000))}`,
      'HttpOnly',
      'SameSite=Lax',
      ...(input.secure ? ['Secure'] : []),
    ]
    res.setHeader('set-cookie', attributes.join('; '))
  }
  seeOther(res, input.base)
}
