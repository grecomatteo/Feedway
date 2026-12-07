import { STATUS_CODES } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import type { H3Event } from 'h3'
import type { z } from 'zod'
import type { ApiContract, ApiTokenScope, FileAnswer } from '@app/contracts'
import type { RequestContext, ResolvedSession } from '@app/application'
import type { OrgActor, PlatformActor } from '@app/domain'
import {
  HttpProblem,
  failureEntry,
  isClientGone,
  issuesFromZod,
  toErrorResponse,
} from './http-errors'

const DEFAULT_MAX_BODY_BYTES = 16 * 1024
const JSON_TYPE = /^application\/json\s*(;|$)/i
/** Room for the multipart boundaries and part headers around an uploaded file. */
const MULTIPART_FRAMING_BYTES = 16 * 1024

type Out<T> = T extends z.ZodType ? z.output<T> : undefined

export interface ApiContext<C extends ApiContract> {
  event: H3Event
  params: Out<C['request']['params']>
  query: Out<C['request']['query']>
  body: Out<C['request']['body']>
  /** The uploaded file of an `upload` route, already within its limit. */
  file: C['upload'] extends { maxBytes: number } ? Buffer : undefined
  /**
   * The raw body of a `binary` route (undefined on any other), never read before the handler:
   * it reads it as it arrives and may stop early (the rest is then discarded and the connection
   * closed). Not narrowed by the contract: `defineContract` does not keep `binary` literal.
   */
  stream: StreamedBody | undefined
  /** null on a public route without a session, and on a route a personal token called */
  session: C['auth'] extends 'public'
    ? ResolvedSession | null
    : C['token'] extends ApiTokenScope
      ? ResolvedSession | null
      : ResolvedSession
  actor: C['scope'] extends 'organization'
    ? OrgActor
    : C['scope'] extends 'platform'
      ? PlatformActor
      : null
  /** written by our proxy middleware (05.client-ip), never by the client */
  ip: string | null
  /**
   * Where the request comes from, for the use case: the panel (`{ ip }`), or the API with the
   * personal token's name (plan 10 Task M9). A route open to tokens passes this, never `{ ip }`.
   */
  request: RequestContext
  userAgent: string | null
}

export interface StreamedBody {
  body: AsyncIterable<Uint8Array>
  /** the declared `Content-Length`; null: sent in chunks */
  length: number | null
  /** the request's `Content-Digest`, as sent */
  digest: string | null
}

export interface ApiRouteOptions {
  /**
   * Requests per client address, shared by every route with the same name; with `by: 'user'`,
   * per person signed in (D-57): the people of an agency behind one network do not share it.
   */
  rateLimit?: { name: string; limit: number; windowMs: number; by?: 'ip' | 'user' }
}

/** Logs an unexpected failure without its message (failureForLog) and answers it. */
export function sendApiError(event: H3Event, error: unknown) {
  const requestId = requestIdOf(event)
  const answer = toErrorResponse(error, requestId)
  if (answer.unexpected) logFailure(event, error)
  setResponseStatus(event, answer.status, STATUS_CODES[answer.status] ?? 'Error')
  for (const [name, value] of Object.entries(answer.headers)) setResponseHeader(event, name, value)
  setResponseHeader(event, 'content-type', 'application/json')
  return answer.body
}

export function logFailure(event: H3Event, error: unknown): void {
  const entry = failureEntry(
    { requestId: requestIdOf(event), method: event.method, path: event.path },
    error,
  )
  try {
    if (isClientGone(error, event.node.req.destroyed || event.node.req.socket.destroyed))
      useDeps().logger.warn(entry, 'request aborted by the client')
    else useDeps().logger.error(entry, 'unhandled error')
  } catch {
    console.error('unhandled error before startup finished', JSON.stringify(entry))
  }
}

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value)
  if (!result.success) throw new HttpProblem('VALIDATION', { issues: issuesFromZod(result.error) })
  return result.data
}

async function readJsonBody(event: H3Event, maxBytes: number): Promise<unknown> {
  if (!JSON_TYPE.test(getRequestHeader(event, 'content-type') ?? ''))
    throw new HttpProblem('UNSUPPORTED_MEDIA_TYPE')
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > maxBytes)
    throw new HttpProblem('REQUEST_TOO_LARGE')
  // already capped by middleware/03.request-body for bodies without a length
  const raw = await readRawBody(event, false)
  if (raw === undefined || raw.length === 0) return undefined
  if (raw.length > maxBytes) throw new HttpProblem('REQUEST_TOO_LARGE')
  try {
    return JSON.parse(raw.toString('utf8')) as unknown
  } catch {
    throw new HttpProblem('BAD_REQUEST')
  }
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024))

/**
 * The one file of a multipart body. A declared length over the limit is refused before
 * anything is read; a body without one was already bounded while read (middleware/03).
 */
async function readUpload(event: H3Event, maxBytes: number): Promise<Buffer> {
  const mediaType = (getRequestHeader(event, 'content-type') ?? '').split(';')[0] ?? ''
  if (mediaType.trim().toLowerCase() !== 'multipart/form-data')
    throw new HttpProblem('UNSUPPORTED_MEDIA_TYPE')
  const tooLarge = () =>
    new HttpProblem('FILE_TOO_LARGE', {
      message: `Il file può pesare al massimo ${String(megabytes(maxBytes))} MB`,
    })
  const limit = maxBytes + MULTIPART_FRAMING_BYTES
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > limit) {
    setResponseHeader(event, 'connection', 'close')
    throw tooLarge()
  }
  const raw = await readRawBody(event, false)
  if (raw !== undefined && raw.length > limit) throw tooLarge()
  const parts = raw === undefined || raw.length === 0 ? [] : await readMultipartFormData(event)
  const noFile = () =>
    new HttpProblem('VALIDATION', {
      // said in the message too: a panel without the field shows only the message
      message: 'Il file non è arrivato: sceglilo di nuovo',
      issues: [{ path: ['file'], message: 'Il file non è arrivato: sceglilo di nuovo' }],
    })
  if (!parts || parts.length !== 1) throw noFile()
  const [part] = parts
  if (part?.name !== 'file' || part.filename === undefined) throw noFile()
  if (part.data.length > maxBytes) throw tooLarge()
  return part.data
}

/**
 * The body of a `binary` route as a stream. A declared length over the limit is refused before
 * anything is read; past the limit while reading, the handler stops (StreamedBody).
 */
function streamedBody(event: H3Event, maxBytes: number): StreamedBody {
  const mediaType = (getRequestHeader(event, 'content-type') ?? '').split(';')[0] ?? ''
  if (mediaType.trim().toLowerCase() !== 'application/octet-stream')
    throw new HttpProblem('UNSUPPORTED_MEDIA_TYPE')
  const declared = getRequestHeader(event, 'content-length')
  const length = declared === undefined ? null : Number(declared)
  if (length !== null && !(Number.isSafeInteger(length) && length >= 0))
    throw new HttpProblem('BAD_REQUEST')
  if (length !== null && length > maxBytes) {
    setResponseHeader(event, 'connection', 'close')
    throw new HttpProblem('REQUEST_TOO_LARGE')
  }
  const req = event.node.req as IncomingMessage
  return {
    // stopping early must not destroy the socket: the answer still has to go out
    body: req.iterator({ destroyOnReturn: false }),
    length,
    digest: getRequestHeader(event, 'content-digest') ?? null,
  }
}

/** A body the handler left unread is discarded, and the connection closes after the answer. */
function dropUnreadBody(event: H3Event) {
  const req = event.node.req as IncomingMessage
  if (req.complete || req.readableEnded) return
  setResponseHeader(event, 'connection', 'close')
  req.resume()
}

/**
 * A download route's answer: the bytes, part of them (206, 416) on a route that serves ranges,
 * or 304 when the client already holds this version.
 */
async function sendFile(
  event: H3Event,
  download: NonNullable<ApiContract['download']>,
  answer: FileAnswer,
) {
  setResponseHeader(event, 'content-type', answer.contentType ?? download.contentType)
  if (download.ranges) setResponseHeader(event, 'accept-ranges', 'bytes')
  if (answer.cacheControl) setResponseHeader(event, 'cache-control', answer.cacheControl)
  if (answer.filename)
    setResponseHeader(
      event,
      'content-disposition',
      `attachment; filename="${answer.filename.replace(/[^\w.-]/g, '_')}"`,
    )
  const release = () => {
    // a stored file stays open until its body is read or abandoned; a stream is destroyed, as
    // the `return` of an iterator that never started would not close it
    if (answer.body instanceof Uint8Array) return
    const body = answer.body as AsyncIterable<Uint8Array> & { destroy?: () => void }
    if (typeof body.destroy === 'function') body.destroy()
    else void body[Symbol.asyncIterator]().return?.()
  }
  if (answer.etag !== undefined) {
    const tag = `"${answer.etag}"`
    setResponseHeader(event, 'etag', tag)
    const asked = getRequestHeader(event, 'if-none-match') ?? ''
    if (asked.split(',').some((t) => t.trim().replace(/^W\//, '') === tag)) {
      release()
      setResponseStatus(event, 304)
      return null
    }
  }
  if (answer.part && download.ranges) {
    const { total, range } = answer.part
    if (range === null) {
      release()
      setResponseHeader(event, 'content-range', `bytes */${String(total)}`)
      setResponseStatus(event, 416)
      return null
    }
    setResponseHeader(
      event,
      'content-range',
      `bytes ${String(range.start)}-${String(range.end)}/${String(total)}`,
    )
    setResponseStatus(event, 206)
  } else if (answer.part) throw new Error('a part of a file from a route that serves no ranges')
  setResponseHeader(event, 'content-length', answer.size)
  if (answer.body instanceof Uint8Array) return Buffer.from(answer.body)
  await sendStream(event, Readable.from(answer.body))
  return null
}

async function limit(
  event: H3Event,
  rule: NonNullable<ApiRouteOptions['rateLimit']>,
  userId: string | null,
) {
  const key =
    rule.by === 'user' && userId !== null
      ? `user:${rule.name}:${userId}`
      : `ip:${rule.name}:${getRequestHeader(event, 'x-app-client-ip') ?? 'unknown'}`
  const hit = await useDeps().rateLimiter.hit(key, rule.limit, rule.windowMs)
  if (!hit.allowed)
    throw new HttpProblem('RATE_LIMITED', { retryAfterSeconds: Math.ceil(hit.retryAfterMs / 1000) })
}

async function authorize(event: H3Event, auth: ApiContract['auth']) {
  if (auth === 'session') return requireActiveSession(event)
  const session = await loadSession(event)
  if (auth === 'session_any_state' && !session) throw new HttpProblem('UNAUTHENTICATED')
  return session
}

/**
 * The platform administrator, from the session. Anyone else gets 404: the routes do not exist
 * for them. The use case reads the role again inside its transaction (`platformAuthor`).
 */
function platformActorOf(session: ResolvedSession | null): PlatformActor {
  if (session?.user.platformRole !== 'admin') throw new HttpProblem('NOT_FOUND')
  return { userId: session.user.id, platformRole: 'admin' }
}

/**
 * A thin `/api/v1` route over its contract (packages/contracts): limits, then session, then
 * agency, then input. So an anonymous caller gets 401 and an invisible agency 404 before any
 * validation could describe the route. The answer is parsed with the response DTO, so a field
 * the contract does not list never leaves; every error goes through http-errors.ts.
 */
export function defineApiRoute<C extends ApiContract>(
  contract: C,
  handler: (ctx: ApiContext<C>) => Promise<z.input<C['response']>> | z.input<C['response']>,
  options: ApiRouteOptions = {},
) {
  const pattern = contract.path.replace(/\{(\w+)\}/g, ':$1')
  return defineEventHandler(async (event) => {
    try {
      if (event.method !== contract.method) throw new HttpProblem('NOT_FOUND')
      const matched = (event.context.matchedRoute as { path?: string } | undefined)?.path
      // a route file wired to the wrong contract would document one route and serve another
      if (matched !== undefined && matched !== pattern)
        throw new Error('route file and contract disagree')
      // a public route counts every caller; any other only callers with a session, so an
      // anonymous flood cannot use up the allowance of people behind the same address
      const isPublic = contract.auth === 'public'
      if (options.rateLimit && isPublic) await limit(event, options.rateLimit, null)
      const ip = getRequestHeader(event, 'x-app-client-ip') ?? null
      const bearer = isPublic ? undefined : bearerOf(event)
      let session: ResolvedSession | null = null
      let actor: OrgActor | PlatformActor | null
      let request: RequestContext = { ip }
      if (bearer !== undefined) {
        // a personal token (plan 10 Task M9): the session is never read for this request
        const granted = await authorizeApiToken(event, contract, bearer)
        if (options.rateLimit) await limit(event, options.rateLimit, granted.actor.userId)
        actor = granted.actor
        request = granted.request
      } else {
        session = await authorize(event, contract.auth)
        // before the limit: someone else behind the administrator's address must not use up
        // their allowance, nor learn from a 429 that the route exists
        const platformActor = contract.scope === 'platform' ? platformActorOf(session) : null
        if (options.rateLimit && !isPublic)
          await limit(event, options.rateLimit, session?.user.id ?? null)
        actor = contract.scope === 'organization' ? await requireOrgActor(event) : platformActor
      }
      const { params, query, body } = contract.request
      const ctx = {
        event,
        params: params ? parse(params, getRouterParams(event, { decode: true })) : undefined,
        query: query ? parse(query, getQuery(event)) : undefined,
        body: body
          ? parse(body, await readJsonBody(event, contract.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES))
          : undefined,
        file: contract.upload ? await readUpload(event, contract.upload.maxBytes) : undefined,
        stream: contract.binary ? streamedBody(event, contract.binary.maxBytes) : undefined,
        session,
        actor,
        ip,
        request,
        userAgent: getRequestHeader(event, 'user-agent') ?? null,
      } as ApiContext<C>
      const answer = contract.response.safeParse(await handler(ctx))
      if (contract.binary) dropUnreadBody(event)
      if (!answer.success) throw new Error('answer does not match the response contract')
      if (contract.download)
        return await sendFile(event, contract.download, answer.data as FileAnswer)
      return answer.data
    } catch (error) {
      if (contract.binary) dropUnreadBody(event)
      return sendApiError(event, error)
    }
  })
}

/** Personal tokens made in «Il mio account»: a stolen session must not mint them in bulk. */
export const API_TOKENS_RATE_LIMIT = {
  name: 'api-tokens',
  limit: 20,
  windowMs: 60_000,
  by: 'user',
} as const

/** The link routes together: 20 requests a minute per address (Task 12). */
export const LINKS_RATE_LIMIT = { name: 'links', limit: 20, windowMs: 60_000 }

/** Password guesses on a stolen session; the use case also limits each person (Task 13). */
export const REAUTH_RATE_LIMIT = { name: 'reauth', limit: 10, windowMs: 60_000 }

/** Each invite is a live link: a stolen session must not mint them in bulk. */
export const INVITES_RATE_LIMIT = { name: 'invites', limit: 30, windowMs: 60_000 }

/** Each change of the system email is a reauth-protected write: a few a minute are plenty. */
export const PLATFORM_SETTINGS_RATE_LIMIT = {
  name: 'platform-settings',
  limit: 10,
  windowMs: 60_000,
}

/** Each test is an email to an address; the use case also limits each administrator (5/10 min). */
export const MAIL_TEST_RATE_LIMIT_ROUTE = { name: 'mail-test', limit: 5, windowMs: 60_000 }

/** Each reset link takes over an account if it leaks. */
export const RESET_LINKS_RATE_LIMIT = { name: 'reset-links', limit: 10, windowMs: 60_000 }

/**
 * The checks of a post (plan 05 Task 2): the editor calls them while the post is written, and
 * each one reads up to 1 MiB of text.
 */
export const POST_CHECKS_RATE_LIMIT = { name: 'post-checks', limit: 120, windowMs: 60_000 }

/**
 * The writes of the posts, for each person: the autosave sends one every 1.5 s at most, and
 * scheduling runs the checks under the agency's scheduling lock.
 */
export const POST_WRITES_RATE_LIMIT = {
  name: 'post-writes',
  limit: 120,
  windowMs: 60_000,
  by: 'user',
} as const

/**
 * The statistics (plan 12b, Task S3): an opening reads the database, and asks Meta only for the
 * totals of a period Feedway lacks (scelta 12), kept once read. «Aggiorna» has its own 5 minutes
 * in the database for each client and post; this limit only keeps a script from hammering it.
 */
export const INSIGHTS_READS_RATE_LIMIT = {
  name: 'insights-reads',
  limit: 60,
  windowMs: 60_000,
  by: 'user',
} as const
export const INSIGHTS_REFRESH_RATE_LIMIT = {
  name: 'insights-refresh',
  limit: 20,
  windowMs: 60_000,
  by: 'user',
} as const

/**
 * Instagram's grid (plan 09 Task 12): each opening is a call to Meta under the agency's app; a
 * picture is only a download from Meta's picture hosts, with the token the opening gave
 * (D-123.32). A person reopening it often stays well within: the panel keeps the tokens it
 * was given while they are fresh, so the browser serves the pictures already downloaded.
 */
export const GRID_READS_RATE_LIMIT = {
  name: 'grid-reads',
  limit: 30,
  windowMs: 60_000,
  by: 'user',
} as const
export const GRID_THUMBNAILS_RATE_LIMIT = {
  name: 'grid-thumbnails',
  limit: 300,
  windowMs: 60_000,
  by: 'user',
} as const

/**
 * The same grid's calls to Meta from everyone together (plan 09 Task 12, D-123.32): the limit
 * of one person does not keep many people, or a script of a Viewer, from using up the account's
 * allowance, which slows the publishing down (D-111). Counted only once the account is known to
 * be an Instagram of a client the person sees, right before the call: who does not see it never
 * uses it up. The pictures call no Meta, but each is a download from its picture hosts through
 * this server: the account's limit keeps many people together from making it a pump.
 */
export const GRID_ACCOUNT_READS_LIMIT = {
  name: 'grid-account-reads',
  limit: 60,
  windowMs: 60_000,
} as const
export const GRID_ACCOUNT_PICTURES_LIMIT = {
  name: 'grid-account-pictures',
  limit: 600,
  windowMs: 60_000,
} as const

/**
 * «Aggiorna» of Instagram's invitations (plan 09 Task 15): each press is a job that reads Meta
 * once per destination; the queue keeps one per post waiting, and a person needs few.
 */
export const COLLABORATORS_REFRESH_RATE_LIMIT = {
  name: 'collaborators-refresh',
  limit: 10,
  windowMs: 60_000,
  by: 'user',
} as const

/** A limit counted on one account of one agency instead of a person or an address. */
export async function limitAccount(
  rule: { name: string; limit: number; windowMs: number },
  organizationId: string,
  accountId: string,
): Promise<void> {
  const key = `account:${rule.name}:${organizationId}:${accountId}`
  const hit = await useDeps().rateLimiter.hit(key, rule.limit, rule.windowMs)
  if (!hit.allowed)
    throw new HttpProblem('RATE_LIMITED', { retryAfterSeconds: Math.ceil(hit.retryAfterMs / 1000) })
}

/** Each photo is decoded and resized: a stolen session must not keep the server busy. */
export const AVATAR_RATE_LIMIT = { name: 'avatar', limit: 30, windowMs: 10 * 60_000 }
/** The agency logo: decoded and resized as a photo, by the Owner only. */
export const LOGO_RATE_LIMIT = { name: 'logo', limit: 30, windowMs: 10 * 60_000 }
/** "Scarica i miei dati": requests and downloads; the use case keeps its own daily limit. */
export const DATA_EXPORT_RATE_LIMIT = { name: 'data-exports', limit: 30, windowMs: 10 * 60_000 }
