import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { clientIp } from '@app/infrastructure'
import type { Logger } from '@app/application'
import type { McpApp } from './server.js'

/**
 * The Node listener of the MCP server. Its port is reached only by the public node (Tailscale
 * Funnel, `docker/tailscale-public/serve.json`), which forwards `/mcp` and the metadata; the
 * address of the client is the last `X-Forwarded-For` entry, the one the proxy wrote. With a
 * domain a second port, MCP_TUNNEL_PORT, is reached only by cloudflared, and there the address
 * is `CF-Connecting-IP` (`address: 'cloudflare'`, ADR 029).
 */
export function mcpListener(
  app: McpApp,
  deps: { logger: Logger; origin: string; address?: 'forwarded' | 'cloudflare' },
) {
  const source = deps.address ?? 'forwarded'
  return (req: IncomingMessage, res: ServerResponse): void => {
    const started = Date.now()
    const method = req.method ?? 'GET'
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    if (path === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
      return
    }
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined) continue
      if (Array.isArray(value)) for (const v of value) headers.append(name, v)
      else headers.set(name, value)
    }
    const ip = clientIp(headers, req.socket.remoteAddress, source)
    const controller = new AbortController()
    res.once('close', () => {
      if (!res.writableFinished) controller.abort()
      // never the token or the body: the method, the path, the answer, the time
      deps.logger.info(
        {
          method,
          path,
          status: res.statusCode,
          durationMs: Date.now() - started,
          entry: source === 'cloudflare' ? 'mcp-tunnel' : 'mcp',
        },
        'request',
      )
    })
    const hasBody = method !== 'GET' && method !== 'HEAD'
    const request = new Request(new URL(req.url ?? '/', deps.origin), {
      method,
      headers,
      signal: controller.signal,
      ...(hasBody && {
        body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
        duplex: 'half',
      }),
    })
    app
      .fetch(request, ip)
      .then(async (answer) => {
        res.statusCode = answer.status
        answer.headers.forEach((value, name) => {
          res.setHeader(name, value)
        })
        res.setHeader('x-content-type-options', 'nosniff')
        if (!answer.body) {
          res.end()
          return
        }
        // backpressure, and the answer cancelled when the client goes away (then aborted: quiet)
        await pipeline(Readable.fromWeb(answer.body), res)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        deps.logger.error({ err: error }, 'mcp request failed')
        if (res.headersSent) res.destroy()
        else
          res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"server_error"}')
      })
  }
}
