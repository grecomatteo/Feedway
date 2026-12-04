import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import type { Logger } from '@app/application'
import { pathForLog } from '../utils/log-path.js'
import type { AccessCheck } from './access.js'

const FORBIDDEN = 'Forbidden\n'

function forbidden(res: ServerResponse) {
  res.statusCode = 403
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.setHeader('content-length', Buffer.byteLength(FORBIDDEN))
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-robots-tag', 'noindex, nofollow')
  // a refused body is not read: the connection closes after the answer
  res.setHeader('connection', 'close')
  res.end(FORBIDDEN)
}

/**
 * The panel's entry from the Cloudflare tunnel (`app.<dominio>`, ADR 029): the same app as the
 * tailnet's port, after the token of Cloudflare Access is checked on every request. `check`
 * null: Access is not configured (PANEL_ACCESS_TEAM and PANEL_ACCESS_AUD empty), and the panel's
 * own sign-in with the second factor is the only door.
 */
export function panelTunnelListener(
  panel: RequestListener,
  check: AccessCheck | null,
  logger: Logger,
): RequestListener {
  return (req: IncomingMessage, res: ServerResponse) => {
    if (check === null) {
      void panel(req, res)
      return
    }
    const header = req.headers['cf-access-jwt-assertion']
    check(typeof header === 'string' ? header : undefined).then(
      (ok) => {
        if (ok) {
          void panel(req, res)
          return
        }
        // never the token: only that one was missing or wrong, and where
        logger.warn(
          { path: pathForLog(req.url ?? '/'), method: req.method, entry: 'panel-tunnel' },
          'request without a valid Access token',
        )
        forbidden(res)
      },
      () => {
        forbidden(res)
      },
    )
  }
}
