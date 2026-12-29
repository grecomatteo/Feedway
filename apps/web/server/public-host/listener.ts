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
import { addressKey, createAddressLimits, type AddressLimits } from './address-limits.js'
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
 * On the tunnel only the pictures (ADR 029): Cloudflare's terms keep the videos off its free CDN,
 * and a request there stops at 100 MB. The same rule is in docker/cloudflared/config.json.
 */
const TUNNEL_MEDIA_PATH = /^\/m\/([\w-]+\.jpg)$/
/**
 * Lookups at once: each is a transaction on the pool the panel uses, so a burst of addresses
 * (the host is public and its name is in the certificate logs) cannot take it (P3, D-08). Meta
 * retries a 503. One address (an IPv6 one by its /64) has one lookup at a time and the others
 * wait their turn, so a single client cannot hold the places Meta needs while Meta's own fetches
 * of a carousel still all answer (security review 1.0, 3.1; D-148 F).
 */
const MAX_LOOKUPS = 3
/** Lookups of one address waiting their turn; beyond, a 503. */
const MAX_WAITING_PER_ADDRESS = 10
const RETRY_AFTER_SECONDS = '5'
/**
 * Nothing to crawl, except Facebook's previews of a link pasted in a chat (prova 0.20.0, C.4.4):
 * `facebookexternalhit` obeys robots.txt, and without a group of its own the Debugger, Messenger
 * and Instagram's messages show an empty card. Only the pages of the links, their pictures and
 * the files Meta publishes (Meta asks hosts to let it in, docs/platforms/meta.md); everything
 * stays `noindex` (`X-Robots-Tag` and the meta tag). WhatsApp and Telegram do not ask.
 */
const ROBOTS = [
  'User-agent: facebookexternalhit',
  'Allow: /share/',
  'Allow: /carica/',
  'Allow: /m/',
  'Disallow: /',
  '',
  'User-agent: *',
  'Disallow: /',
  '',
].join('\n')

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

/**
 * Which entry a listener is (ADR 029). Without a domain, Funnel serves everything (`all`); with
 * one, Funnel serves only the files Meta downloads (`media`) and the tunnel everything else
 * (`pages`), plus the pictures for Meta, which has Funnel behind when one of the two is down.
 */
export interface PublicEntry {
  serves: 'all' | 'media' | 'pages'
  /**
   * Where the client's address is: the last `X-Forwarded-For` entry Funnel wrote, or
   * `CF-Connecting-IP` on the tunnel's port, which only cloudflared reaches.
   */
  address: 'forwarded' | 'cloudflare'
}

export const FUNNEL_ENTRY: PublicEntry = { serves: 'all', address: 'forwarded' }

/** The address the request comes from, as the entry's proxy says it. */
function addressOf(req: IncomingMessage, entry: PublicEntry): string | null {
  const headers = new Headers()
  const forwarded = req.headers['x-forwarded-for']
  const edge = req.headers['cf-connecting-ip']
  if (typeof forwarded === 'string') headers.set('x-forwarded-for', forwarded)
  if (typeof edge === 'string') headers.set('cf-connecting-ip', edge)
  return clientIp(headers, req.socket.remoteAddress, entry.address)
}

function busy(res: ServerResponse, head: boolean) {
  res.setHeader('retry-after', RETRY_AFTER_SECONDS)
  text(res, 503, 'Service Unavailable', head)
}

/** Who a media lookup is for: the address's key, or null when it is unknown. */
function mediaClient(req: IncomingMessage, entry: PublicEntry): string | null {
  const address = addressOf(req, entry)
  return address === null ? null : addressKey(address)
}

/** The request listener of a public entry. */
export function publicHostListener(
  deps: Deps,
  limits: AddressLimits = createAddressLimits(),
  entry: PublicEntry = FUNNEL_ENTRY,
) {
  const own = entry.serves === 'media' ? deps.config.mediaUrl : deps.config.publicUrl
  const hsts = own?.protocol === 'https:'
  const publicOrigin = deps.config.publicUrl?.origin ?? 'http://localhost'
  let lookups = 0
  /** Addresses with a lookup in progress, by `addressKey`, and the lookups waiting after it. */
  const looking = new Map<string, (() => void)[]>()
  /** False: too many are already waiting for this address. */
  const turnOf = async (client: string): Promise<boolean> => {
    const waiting = looking.get(client)
    if (!waiting) {
      looking.set(client, [])
      return true
    }
    if (waiting.length >= MAX_WAITING_PER_ADDRESS) return false
    await new Promise<void>((resolve) => waiting.push(resolve))
    return true
  }
  const endTurn = (client: string) => {
    const next = looking.get(client)?.shift()
    if (next) next()
    else looking.delete(client)
  }
  return (req: IncomingMessage, res: ServerResponse): void => {
    const started = Date.now()
    const requestId = deps.ids.newId()
    res.setHeader('x-request-id', requestId)
    baseHeaders(res, hsts)
    const method = req.method ?? 'GET'
    const head = method === 'HEAD'
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    const tunnel = entry.serves === 'pages'
    const media = (tunnel ? TUNNEL_MEDIA_PATH : MEDIA_PATH).exec(path)
    // Cloudflare keeps a .jpg by its extension, a 404 too: none of them may stay there, so a
    // deleted file is gone at once
    if (tunnel && media) res.setHeader('cache-control', 'no-store')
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
          entry: tunnel ? 'public-tunnel' : 'public',
        },
        'request',
      )
    })
    // the media stay out of the limits: Meta fetches them for every agency (`AddressLimits`)
    const address = media ? null : addressOf(req, entry)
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
        const valid = isPublicMediaName(name)
        const from = valid ? mediaClient(req, entry) : null
        if (from !== null && !(await turnOf(from))) {
          busy(res, head)
          return
        }
        if (valid && lookups >= MAX_LOOKUPS) {
          if (from !== null) endTurn(from)
          busy(res, head)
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
          if (from !== null) endTurn(from)
        }
        if (!file) {
          text(res, 404, 'Not Found', head)
          return
        }
        await (tunnel
          ? sendMedia(req, res, file, head, 'no-store')
          : sendMedia(req, res, file, head))
        return
      }
      // with a domain the pages are on the tunnel's name only (ADR 029)
      const pages = entry.serves !== 'media'
      if (pages && path.startsWith(SHARE_PREFIX)) {
        await serveShare(req, res, deps, { path, method, secure: hsts, address })
        return
      }
      if (pages && path.startsWith(UPLOAD_PREFIX)) {
        await serveUpload(req, res, deps, { path, method, address })
        return
      }
      // the agents' authorization server (plan 10 Task M2)
      if (pages && isAgentAccessPath(path)) {
        await serveAgentAccess(deps.oauth, publicOrigin, req, res, path, address)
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
