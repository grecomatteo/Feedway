import type { IncomingMessage, ServerResponse } from 'node:http'
import { clientIp } from '@app/infrastructure'
import type { OAuthHttp } from '../utils/deps.js'

/**
 * The agents' authorization server on the public entry (plan 10 Task M2, spec agenti e MCP §9.4):
 * Claude's and ChatGPT's servers read its metadata, register, and exchange codes for tokens here.
 * The person never signs in on this address: `/oauth2/authorize` sends the browser to the
 * panel's «Collega un agente», behind Tailscale. Only the paths below answer; the instance's own
 * hook refuses any other of its endpoints.
 */

const OAUTH_PATH = /^\/api\/auth\/oauth2\/(authorize|token|register|introspect|revoke)$/
const METADATA_PATHS: ReadonlySet<string> = new Set([
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/api/auth',
])
/** A registration or a token request is a few hundred bytes. */
const MAX_BODY_BYTES = 16 * 1024

export function isAgentAccessPath(path: string): boolean {
  return OAUTH_PATH.test(path) || METADATA_PATHS.has(path)
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const piece = chunk as Buffer
    size += piece.length
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge()
    chunks.push(piece)
  }
  return Buffer.concat(chunks)
}

function toRequest(req: IncomingMessage, origin: string, body: Buffer | null): Request {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    // the client's address is ours to say, never the client's (rate limits, logs)
    if (name === 'x-app-client-ip') continue
    if (Array.isArray(value)) for (const v of value) headers.append(name, v)
    else headers.set(name, value)
  }
  const ip = clientIp(headers, req.socket.remoteAddress)
  if (ip !== null) headers.set('x-app-client-ip', ip)
  // no cookie of the panel exists on this address; one sent anyway is not ours to read
  headers.delete('cookie')
  // `/oauth2/authorize` is opened by the person's browser: it always answers with a redirect,
  // never with the JSON the library gives a script (`Sec-Fetch-Mode: cors`)
  if (new URL(req.url ?? '/', origin).pathname.endsWith('/oauth2/authorize')) {
    headers.delete('sec-fetch-mode')
    headers.delete('accept')
  }
  return new Request(new URL(req.url ?? '/', origin), {
    method: req.method ?? 'GET',
    headers,
    ...(body && body.length > 0 ? { body: new Uint8Array(body) } : {}),
  })
}

async function send(res: ServerResponse, answer: Response, head: boolean): Promise<void> {
  res.statusCode = answer.status
  answer.headers.forEach((value, name) => {
    // the session cookie of this instance is never set on the public address
    if (name === 'set-cookie') return
    res.setHeader(name, value)
  })
  // tokens are never kept by a cache (RFC 6749 §5.1)
  res.setHeader('cache-control', 'no-store')
  const body = Buffer.from(await answer.arrayBuffer())
  res.setHeader('content-length', body.length)
  res.end(head ? undefined : body)
}

/** Serves one OAuth request of the public entry; the caller checked `isAgentAccessPath`. */
export async function serveAgentAccess(
  oauth: OAuthHttp | null,
  publicOrigin: string,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): Promise<void> {
  const method = req.method ?? 'GET'
  const head = method === 'HEAD'
  const plain = (status: number, text: string) => {
    res.statusCode = status
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    res.setHeader('content-length', Buffer.byteLength(text))
    res.end(head ? undefined : text)
  }
  if (!oauth) {
    plain(404, 'Not Found')
    return
  }
  if (METADATA_PATHS.has(path)) {
    if (method !== 'GET' && !head) {
      res.setHeader('allow', 'GET, HEAD')
      plain(405, 'Method Not Allowed')
      return
    }
    await send(res, await oauth.metadata(toRequest(req, publicOrigin, null)), head)
    return
  }
  const allowed = path.endsWith('/authorize') ? ['GET', 'HEAD'] : ['POST']
  if (!allowed.includes(method)) {
    res.setHeader('allow', allowed.join(', '))
    plain(405, 'Method Not Allowed')
    return
  }
  let body: Buffer | null = null
  if (method === 'POST') {
    try {
      body = await readBody(req)
    } catch (error) {
      if (!(error instanceof BodyTooLarge)) throw error
      plain(413, 'Payload Too Large')
      return
    }
  }
  await send(res, await oauth.handler(toRequest(req, publicOrigin, body)), head)
}
