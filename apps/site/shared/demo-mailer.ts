/**
 * The Worker that sends the «Richiedi una demo» email (ADR 016, prova 0.21.1 point 14): Pages
 * Functions get no `send_email` binding, so the function calls this Worker through a service
 * binding. The Worker has no public address (workers/demo-mail/wrangler.jsonc); its settings live
 * only in Cloudflare (docs/runbooks/sito-pubblico.md §3):
 *   MAIL       send_email binding (Email Routing, towards a verified destination address)
 *   DEMO_FROM  sender on the site's domain, e.g. demo@<dominio>
 *   DEMO_TO    Matteo's verified address (a secret, never in the repository)
 */
import { buildDemoEmail, parseDemoRequest } from './demo-request.ts'

export const MAILER_SEND_PATH = '/send'
export const MAILER_HEALTH_PATH = '/health'

export interface MailerEnv {
  MAIL?: { send(message: unknown): Promise<unknown> }
  DEMO_FROM?: string
  DEMO_TO?: string
}

/** Builds the runtime's `EmailMessage`; passed in so the logic runs outside the Workers runtime. */
export type MakeMessage = (from: string, to: string, raw: string) => unknown

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface MailerConfig {
  mail: { send(message: unknown): Promise<unknown> }
  from: string
  to: string
  host: string
}

function readConfig(env: MailerEnv): { config: MailerConfig } | { missing: string[] } {
  const missing: string[] = []
  const mail = env.MAIL
  const from = env.DEMO_FROM ?? ''
  const to = env.DEMO_TO ?? ''
  if (typeof mail?.send !== 'function') missing.push('MAIL')
  if (!ADDRESS.test(from)) missing.push('DEMO_FROM')
  if (!ADDRESS.test(to)) missing.push('DEMO_TO')
  if (!mail || missing.length > 0) return { missing }
  return { config: { mail, from, to, host: from.slice(from.indexOf('@') + 1) } }
}

export async function handleMailer(
  request: Request,
  env: MailerEnv,
  makeMessage: MakeMessage,
  date: Date,
): Promise<Response> {
  const path = new URL(request.url).pathname
  const read = readConfig(env)
  if ('missing' in read) console.error(`demo mail: missing settings ${read.missing.join(', ')}`)

  if (request.method === 'GET' && path === MAILER_HEALTH_PATH) {
    return 'missing' in read
      ? json(503, { ready: false, missing: read.missing })
      : json(200, { ready: true })
  }
  if (request.method !== 'POST' || path !== MAILER_SEND_PATH) return json(404, { ok: false })
  if ('missing' in read) return json(503, { ok: false, missing: read.missing })
  const { mail, from, to, host } = read.config

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(422, { ok: false })
  }
  // the function checked the form already: checked again, so the headers stay safe whoever calls
  const input = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const parsed = parseDemoRequest({ ...input, website: '', startedAt: '' }, date.getTime())
  if (!parsed.ok) return json(422, { ok: false })

  const raw = buildDemoEmail(parsed.request, {
    from,
    to,
    date,
    messageId: `<${crypto.randomUUID()}@${host}>`,
  })
  try {
    await mail.send(makeMessage(from, to, raw))
  } catch (error) {
    // Email Routing's errors carry a code (E_RECIPIENT_NOT_ALLOWED and similar), never the content
    const code = (error as { code?: unknown } | null)?.code
    console.error(`demo mail: send failed${typeof code === 'string' ? ` (${code})` : ''}`)
    return json(502, { ok: false })
  }
  return json(200, { ok: true })
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
