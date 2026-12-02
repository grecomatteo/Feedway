import type { IncomingMessage, ServerResponse } from 'node:http'
import { isPublicMediaName, readPublicMediaFile } from '@app/application'
import type { MediaFile } from '@app/application'
import { sendMedia, text } from './respond.js'
import { SHARE_PREFIX, serveShare } from './share/handler.js'
import { UPLOAD_PREFIX, serveUpload } from './upload/handler.js'
import { parseByteRange } from '../utils/byte-range.js'
import { pathForLog } from '../utils/log-path.js'
import { clientIp } from '@app/infrastructure'
import { isAgentAccessPath, serveAgentAccess } from './oauth.js'
import { createAddressLimits, type AddressLimits } from './address-limits.js'
import type { Deps } from '../utils/deps.js'

/**
 * The public host (spec §16.1, ADR 005, plan 04 Task 11): a listener of its own on PUBLIC_PORT,
 * the only port Tailscale Funnel (or the tunnel) reaches. It is not the panel's app with a
 * filter in front: nothing of the panel (pages, API, static files, session, cookies) is mounted
 * here, so the entry is told by the port and the `Host` a client sends changes nothing.
 * Only `/m/{token}.{jpg|mp4}`, `/share/*` (the client's page, plan 10 Task 5), `/carica/*` (the
 * agents' upload links, plan 10 Task M5), `/robots.txt` and the agents' OAuth endpoints (plan 10
 * Task M2) answer.
 */

const MEDIA_PATH = /^\/m\/([^/]+)$/
/**
 * Lookups at once: each is a transaction on the pool the panel uses, so a burst of addresses
 * (the host is public and its name is in the certificate logs) cannot take it (P3, D-08). Meta
 * retries a 503.
 */
const MAX_LOOKUPS = 3
const RETRY_AFTER_SECONDS = '5'
const ROBOTS = 'User-agent: *\nDisallow: /\n'

/** On every answer, errors included: nothing to run, sniff, frame or index. */
function baseHeaders(res: ServerResponse, hsts: boolean) {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-robots-tag', 'noindex, nofollow')
  res.setHeader('content-security-policy', "default-src 'none'; sandbox")
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('cross-origin-resource-policy', 'cross-origin')
  if (hsts) res.setHeader('strict-transport-security', 'max-age=31536000')
}

/** What browsers and crawlers ask for by themselves: a 404 there is no guess. */
const BROWSER_OWN_PATH = /^\/(?:robots\.txt|favicon\.ico|apple-touch-icon[\w-]*\.png)$/

/** The address the request comes from: the last hop Funnel (or the tunnel) added. */
function addressOf(req: IncomingMessage): string | null {
  const forwarded = req.headers['x-forwarded-for']
  return clientIp(
    new Headers(typeof forwarded === 'string' ? { 'x-forwarded-for': forwarded } : {}),
    req.socket.remoteAddress,
  )
}

/** The request listener of the public entry. */
export function publicHostListener(deps: Deps, limits: AddressLimits = createAddressLimits()) {
  const hsts = deps.config.publicUrl?.protocol === 'https:'
  const publicOrigin = deps.config.publicUrl?.origin ?? 'http://localhost'
  let lookups = 0
  return (req: IncomingMessage, res: ServerResponse): void => {
    const started = Date.now()
    const requestId = deps.ids.newId()
    res.setHeader('x-request-id', requestId)
    baseHeaders(res, hsts)
    const method = req.method ?? 'GET'
    const head = method === 'HEAD'
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    const media = MEDIA_PATH.exec(path)
    // never the token in the log: whoever reads the log could fetch the file
    const logged = pathForLog(req.url ?? '/')
    res.once('close', () => {
      deps.logger.info(
        {
          requestId,
          method,
          path: logged,
          status: res.statusCode,
          durationMs: Date.now() - started,
          entry: 'public',
        },
        'request',
      )
    })
    // the media stay out of the limits: Meta fetches them for every agency (`AddressLimits`)
    const address = media ? null : addressOf(req)
    // a name that leads nowhere counts against the address, except what browsers ask on their own
    res.once('finish', () => {
      if (res.statusCode === 404 && !BROWSER_OWN_PATH.test(path)) limits.miss(address, Date.now())
    })
    const serve = async () => {
      const allowed = limits.check(address, Date.now())
      if (!allowed.allowed) {
        res.setHeader('retry-after', String(allowed.retryAfterSeconds))
        text(res, 429, 'Too Many Requests', head)
        return
      }
      if (path === '/robots.txt' || media) {
        if (method !== 'GET' && !head) {
          res.setHeader('allow', 'GET, HEAD')
          text(res, 405, 'Method Not Allowed', false)
          return
        }
        if (!media) {
          text(res, 200, ROBOTS, head)
          return
        }
        const name = media[1] ?? ''
        if (isPublicMediaName(name) && lookups >= MAX_LOOKUPS) {
          res.setHeader('retry-after', RETRY_AFTER_SECONDS)
          text(res, 503, 'Service Unavailable', head)
          return
        }
        const header = req.headers.range
        lookups += 1
        let file: MediaFile | null
        try {
          file = await readPublicMediaFile(deps, {
            name,
            range: parseByteRange(Array.isArray(header) ? undefined : header),
          })
        } finally {
          lookups -= 1
        }
        if (!file) {
          text(res, 404, 'Not Found', head)
          return
        }
        await sendMedia(req, res, file, head)
        return
      }
      if (path.startsWith(SHARE_PREFIX)) {
        await serveShare(req, res, deps, { path, method, secure: hsts })
        return
      }
      if (path.startsWith(UPLOAD_PREFIX)) {
        await serveUpload(req, res, deps, { path, method })
        return
      }
      // the agents' authorization server (plan 10 Task M2)
      if (isAgentAccessPath(path)) {
        await serveAgentAccess(deps.oauth, publicOrigin, req, res, path)
        return
      }
      // anything else, the panel's paths included, is not here
      if (method !== 'GET' && !head) {
        res.setHeader('allow', 'GET, HEAD')
        text(res, 405, 'Method Not Allowed', false)
        return
      }
      text(res, 404, 'Not Found', head)
    }
    serve().catch((error: unknown) => {
      // a client that went away in the middle of a file is not a failure of ours
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET') return
      deps.logger.error({ err: error, requestId, entry: 'public' }, 'public request failed')
      if (res.headersSent) res.destroy()
      else text(res, 500, 'Internal Server Error', head)
    })
  }
}
