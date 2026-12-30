import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { parseFields, renderObject } from './fields.ts'
import {
  loadFixtures,
  type DebugData,
  type EdgeItem,
  type Fixtures,
  type GraphObject,
  type TokenFixture,
} from './fixtures.ts'
import { createFacebookPublishing } from './facebook-publishing.ts'
import { createInsights } from './insights.ts'
import { addLoadWorld, type Latency, type LoadWorld } from './load.ts'
import {
  createPublishing,
  take,
  type PublishedMedia,
  type PublishingAnswer,
  type ReceivedBytes,
} from './publishing.ts'
import {
  matches,
  type ActiveScenario,
  type Match,
  type ScenarioArgs,
  type ScenarioName,
  type ScenarioOptions,
} from './scenarios.ts'

export interface MetaMockCall {
  method: string
  version: string
  /** Path without the version: `/me/accounts`, `/oauth/access_token`. */
  path: string
  params: Record<string, string>
  /** Where the access token came from. */
  tokenIn: 'header' | 'query' | 'none'
}

export interface MetaMock {
  /** Base address: the Graph API is at `<url>/<version>/…`, the login dialog at `<url>/<version>/dialog/oauth`. */
  url: string
  scenario<N extends ScenarioName>(name: N, ...args: ScenarioArgs<N>): void
  calls(): MetaMockCall[]
  stop(): Promise<void>
}

interface GraphErrorBody {
  message: string
  type: string
  code: number
  error_subcode?: number
}

interface Usage {
  call_count: number
  total_cputime: number
  total_time: number
}

const NORMAL_USAGE: Usage = { call_count: 4, total_cputime: 2, total_time: 3 }
const FULL_USAGE: Usage = { call_count: 100, total_cputime: 100, total_time: 100 }
const DEFAULT_LIMIT = 25
/** The permissions of the cover of a Facebook reel (D-120.9), added by `permissions_added`. */
const COVER_PERMISSIONS = ['pages_manage_engagement', 'pages_read_user_content']
const VERSIONED = /^\/(v\d+\.\d+)(\/.*)$/
// the profile pictures, served by the mock itself as Meta's CDN serves them (no token)
const PICTURE = /^\/pictures\/([a-z0-9-]+)\.jpg$/
// rupload.facebook.com, served by the mock on its own address (plan 07, Task 5)
const UPLOAD = /^\/(video-upload|ig-api-upload)\/(v\d+\.\d+)\/([0-9]{1,32})$/
const PICTURES_DIR = new URL('../fixtures/pictures/', import.meta.url)
/** Fixture addresses start with this placeholder: the mock's own address replaces it. */
const SELF_PLACEHOLDER = '{{mock}}'

const RATE_LIMIT_MESSAGES: Record<number, string> = {
  4: '(#4) Application request limit reached',
  17: '(#17) User request limit reached',
  32: '(#32) Page request limit reached',
  613: '(#613) Calls to this api have exceeded the rate limit.',
  80001: '(#80001) There have been too many calls to this Page account.',
  80002: '(#80002) There have been too many calls to this Instagram account.',
}

const unsupportedGet = (id: string): GraphErrorBody => ({
  message: `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`,
  type: 'GraphMethodException',
  code: 100,
  error_subcode: 33,
})

const fbtraceId = () => randomBytes(8).toString('base64url')
const cursor = (offset: number) => Buffer.from(String(offset)).toString('base64url')
const offsetOf = (value: string | undefined) =>
  value === undefined ? 0 : Number(Buffer.from(value, 'base64url').toString()) || 0

export interface MetaMockOptions {
  port?: number
  /** The address to listen on; only the load test opens it to its containers (plan 11 Task 6). */
  host?: string
  /** The load test's agencies, next to the fixtures (`load.ts`). */
  load?: LoadWorld
  /** How long each Graph API call waits before it is answered; none by default. */
  latency?: Latency
}

export async function startMetaMock(opts: MetaMockOptions = {}): Promise<MetaMock> {
  const fresh = (): Fixtures => {
    const fixtures = loadFixtures()
    if (opts.load !== undefined) addLoadWorld(fixtures, opts.load)
    return fixtures
  }
  let data: Fixtures = fresh()
  let active: ActiveScenario[] = []
  let calls: MetaMockCall[] = []
  const codes = new Map<string, { redirectUri: string; token: string; used: boolean }>()
  const timers = new Set<NodeJS.Timeout>()
  const removed = new Set<string>()
  const deletedPosts = new Map<string, 10 | 33>()
  /** The mock's own address as each request reached it, for the picture addresses. */
  const origins = new WeakMap<ServerResponse, string>()

  const scenariosNamed = <N extends ScenarioName>(name: N) =>
    active.filter((s): s is Extract<ActiveScenario, { name: N }> => s.name === name)
  const has = (name: ScenarioName) => active.some((s) => s.name === name)
  const inlineQuota = (igUserId: string) =>
    (data.edges[`${igUserId}/content_publishing_limit`]?.[0] ?? {}) as {
      quota_usage?: number
      config?: { quota_total?: number }
    }
  const publishing = createPublishing({
    // a fresh copy each time: a test that publishes never changes the next one's
    seed: () => structuredClone(data.media) as unknown as PublishedMedia[],
    scenarios: scenariosNamed,
    isInstagramAccount: (id) => typeof data.objects[id]?.username === 'string',
    quotaTotal: (id) => inlineQuota(id).config?.quota_total ?? 50,
    quotaUsedBefore: (id) => inlineQuota(id).quota_usage ?? 0,
  })
  const facebook = createFacebookPublishing({
    scenarios: scenariosNamed,
    isPage: (id) => typeof data.objects[id]?.category === 'string',
    pageToken: (pageId) =>
      Object.entries(data.tokens).find(
        ([value, t]) => t.subject === pageId && value.startsWith('mock-page-token-'),
      )?.[0],
  })
  const ownerOf = (id: string) => publishing.ownerOf(id) ?? facebook.ownerOf(id)
  const insights = createInsights({
    scenarios: scenariosNamed,
    isInstagramAccount: (id) => typeof data.objects[id]?.username === 'string',
    isPage: (id) => typeof data.objects[id]?.category === 'string',
    instagramMedia: (id) => publishing.media(id),
    pageOf: (id) => facebook.ownerOf(id),
    now: () => new Date(),
  })

  function send(
    res: ServerResponse,
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ): void {
    res.writeHead(status, { 'content-type': 'application/json; charset=UTF-8', ...headers })
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    res.end(text.replaceAll(SELF_PLACEHOLDER, origins.get(res) ?? 'http://meta-mock.invalid'))
  }

  function sendError(
    res: ServerResponse,
    error: GraphErrorBody,
    status = 400,
    headers: Record<string, string> = {},
  ): void {
    send(res, status, { error: { ...error, fbtrace_id: fbtraceId() } }, headers)
  }

  const percent = (value: number): Usage => ({
    call_count: value,
    total_cputime: value,
    total_time: value,
  })

  function usageHeaders(token: TokenFixture | undefined, full: boolean, minutes = 0) {
    const high = full ? undefined : scenariosNamed('usage_high')[0]
    const app = full
      ? FULL_USAGE
      : high?.opts.app !== undefined
        ? percent(high.opts.app)
        : NORMAL_USAGE
    const business = full
      ? FULL_USAGE
      : high?.opts.business !== undefined
        ? percent(high.opts.business)
        : NORMAL_USAGE
    const regain = full ? minutes : (high?.opts.minutesToRegain ?? 0)
    const headers: Record<string, string> = { 'x-app-usage': JSON.stringify(app) }
    if (token !== undefined)
      headers['x-business-use-case-usage'] = JSON.stringify({
        [token.business]: [
          { type: 'instagram', ...business, estimated_time_to_regain_access: regain },
        ],
      })
    return headers
  }

  /**
   * Infrastructure faults: they replace the answer before Meta looks at the request. The
   * pictures (the CDN) fail only for a fault that names their path.
   */
  function fault(
    path: string,
    token: TokenFixture | undefined,
    res: ServerResponse,
    carryOn: () => void,
  ): boolean {
    const isPicture = PICTURE.test(path)
    const hit = active.find(
      (s) =>
        ['rate_limited', 'transient_error', 'error', 'timeout', 'malformed', 'html_5xx'].includes(
          s.name,
        ) &&
        s.remaining > 0 &&
        (!isPicture || (s.opts as Match).path !== undefined) &&
        matches(s.opts as Match, path),
    )
    if (hit === undefined) return false
    hit.remaining -= 1
    const retryAfter = (value: number | undefined): Record<string, string> =>
      value === undefined ? {} : { 'retry-after': String(value) }
    switch (hit.name) {
      case 'rate_limited': {
        const code = hit.opts.code ?? 80002
        sendError(
          res,
          { message: RATE_LIMIT_MESSAGES[code] ?? 'Rate limit', type: 'OAuthException', code },
          400,
          usageHeaders(token, true, hit.opts.minutesToRegain ?? 5),
        )
        return true
      }
      case 'transient_error':
        sendError(
          res,
          {
            message: 'An unexpected error has occurred. Please retry your request later.',
            type: 'OAuthException',
            code: hit.opts.code ?? 2,
          },
          hit.opts.status ?? 500,
          retryAfter(hit.opts.retryAfter),
        )
        return true
      case 'error':
        sendError(
          res,
          {
            message: `(#${String(hit.opts.code)}) Error written by meta-mock`,
            type: hit.opts.type ?? 'OAuthException',
            code: hit.opts.code,
            ...(hit.opts.subcode === undefined ? {} : { error_subcode: hit.opts.subcode }),
          },
          hit.opts.status ?? 400,
          retryAfter(hit.opts.retryAfter),
        )
        return true
      case 'timeout': {
        const timer = setTimeout(() => {
          timers.delete(timer)
          carryOn()
        }, hit.opts.delayMs ?? 15_000)
        timers.add(timer)
        return true
      }
      case 'malformed':
        send(res, 200, hit.opts.body ?? '{"data":[{"id":"5000000000000001","name":')
        return true
      case 'html_5xx':
        res.writeHead(hit.opts.status ?? 502, {
          'content-type': 'text/html; charset=utf-8',
          ...retryAfter(hit.opts.retryAfter),
        })
        res.end(
          '<!DOCTYPE html><html><head><title>Error</title></head><body>Sorry, something went wrong.</body></html>',
        )
        return true
      default:
        return false
    }
  }

  function debugDataFor(input: string, token: TokenFixture | undefined): Record<string, unknown> {
    if (token?.debug === undefined)
      return {
        is_valid: false,
        scopes: [],
        error: { code: 190, message: 'Invalid OAuth access token.' },
      }
    const debug: DebugData = structuredClone(token.debug)
    for (const s of scenariosNamed('permissions_added')) {
      if (s.opts.token !== undefined && s.opts.token !== input) continue
      for (const permission of s.opts.permissions ?? COVER_PERMISSIONS)
        if (!debug.scopes.includes(permission)) {
          debug.scopes.push(permission)
          debug.granular_scopes.push({ scope: permission })
        }
    }
    for (const s of scenariosNamed('permission_missing')) {
      if (s.opts.token !== undefined && s.opts.token !== input) continue
      const permission = s.opts.permission ?? 'instagram_content_publish'
      debug.scopes = debug.scopes.filter((p) => p !== permission)
      debug.granular_scopes = debug.granular_scopes.filter((g) => g.scope !== permission)
    }
    const expired = expiry(input)
    if (expired !== undefined)
      return {
        ...debug,
        is_valid: false,
        // a revoked token keeps expires_at 0 (460, recorded on 2026-11-12): only 463 has a date
        ...(expired === 463 && { expires_at: debug.issued_at + 3600 }),
        error: { code: 190, subcode: expired, message: 'Session has expired.' },
      }
    return { ...debug }
  }

  /** The subcode of the token's `token_expired` scenario; undefined: the token works. */
  const expiry = (token: string) => {
    const hit = scenariosNamed('token_expired').find(
      (s) => s.opts.token === undefined || s.opts.token === token,
    )
    return hit === undefined ? undefined : (hit.opts.subcode ?? 463)
  }

  function invalidLogin(res: ServerResponse): void {
    res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!DOCTYPE html><html><body>Invalid login request.</body></html>')
  }

  function dialog(params: URLSearchParams, res: ServerResponse): void {
    const redirectUri = params.get('redirect_uri')
    const state = params.get('state')
    if (
      params.get('client_id') !== data.app.id ||
      params.get('config_id') !== data.app.configId ||
      redirectUri === null ||
      state === null
    ) {
      invalidLogin(res)
      return
    }
    let back: URL
    try {
      back = new URL(redirectUri)
    } catch {
      invalidLogin(res)
      return
    }
    if (has('access_denied')) {
      back.searchParams.set('error', 'access_denied')
      back.searchParams.set('error_code', '200')
      back.searchParams.set('error_description', 'Permissions error')
      back.searchParams.set('error_reason', 'user_denied')
    } else {
      const login = data.logins[has('personal_ig_profile') ? 'personal_ig' : 'client']
      const code = `mock-code-${randomBytes(12).toString('hex')}`
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- both logins are in the fixtures
      codes.set(code, { redirectUri, token: login!.token, used: false })
      back.searchParams.set('code', code)
    }
    back.searchParams.set('state', state)
    res.writeHead(302, { location: back.toString() })
    res.end()
  }

  function exchange(params: URLSearchParams, res: ServerResponse): void {
    if (
      params.get('client_id') !== data.app.id ||
      params.get('client_secret') !== data.app.secret
    ) {
      sendError(res, {
        message: 'Error validating application.',
        type: 'OAuthException',
        code: 101,
      })
      return
    }
    const issued = codes.get(params.get('code') ?? '')
    if (issued === undefined) {
      sendError(res, {
        message: 'Invalid verification code format.',
        type: 'OAuthException',
        code: 100,
        error_subcode: 36007,
      })
      return
    }
    if (issued.used) {
      sendError(res, {
        message: 'This authorization code has been used.',
        type: 'OAuthException',
        code: 100,
        error_subcode: 36009,
      })
      return
    }
    if (params.get('redirect_uri') !== issued.redirectUri) {
      sendError(res, {
        message:
          'Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request',
        type: 'OAuthException',
        code: 100,
        error_subcode: 36008,
      })
      return
    }
    issued.used = true
    send(res, 200, { access_token: issued.token, token_type: 'bearer' })
  }

  function debugToken(params: URLSearchParams, appToken: string | undefined, res: ServerResponse) {
    if (appToken !== `${data.app.id}|${data.app.secret}`) {
      sendError(
        res,
        {
          message: 'Invalid OAuth access token - Cannot parse access token',
          type: 'OAuthException',
          code: 190,
        },
        401,
      )
      return
    }
    const input = params.get('input_token')
    if (input === null) {
      sendError(res, {
        message: '(#100) The parameter input_token is required',
        type: 'OAuthException',
        code: 100,
      })
      return
    }
    send(
      res,
      200,
      { data: debugDataFor(input, data.tokens[input]) },
      usageHeaders(undefined, false),
    )
  }

  function answer(res: ServerResponse, a: PublishingAnswer, headers: Record<string, string>) {
    const deliver = () => {
      if ('error' in a) sendError(res, a.error, a.status, headers)
      else send(res, a.status, a.body, headers)
    }
    const delayMs = 'delayMs' in a ? a.delayMs : undefined
    if (delayMs === undefined) {
      deliver()
      return
    }
    const timer = setTimeout(() => {
      timers.delete(timer)
      deliver()
    }, delayMs)
    timers.add(timer)
  }

  async function graph(
    method: string,
    path: string,
    params: URLSearchParams,
    tokenValue: string | undefined,
    res: ServerResponse,
    self: string,
    extra: {
      version: string
      upload?: {
        instagram: boolean
        videoId: string
        fileUrl: string | null
        bytes: ReceivedBytes | null
      }
    },
  ): Promise<void> {
    const { version } = extra
    if (tokenValue === undefined) {
      sendError(res, {
        message: 'An access token is required to request this resource.',
        type: 'OAuthException',
        code: 104,
      })
      return
    }
    const token = data.tokens[tokenValue]
    if (token === undefined) {
      sendError(
        res,
        {
          message: 'Invalid OAuth access token - Cannot parse access token',
          type: 'OAuthException',
          code: 190,
        },
        401,
      )
      return
    }
    const proof = params.get('appsecret_proof')
    if (proof === null) {
      sendError(res, {
        message: 'API calls from the server require an appsecret_proof argument',
        type: 'GraphMethodException',
        code: 100,
      })
      return
    }
    // the proof is signed over the mock's own copy of the token, never over the request's text:
    // the same value, but a fake token is not a password to hash (CodeQL js/insufficient-password-hash)
    const known = Object.keys(data.tokens).find((k) => k === tokenValue) ?? ''
    if (proof !== createHmac('sha256', data.app.secret).update(known).digest('hex')) {
      sendError(res, {
        message: 'Invalid appsecret_proof provided in the API argument',
        type: 'GraphMethodException',
        code: 100,
      })
      return
    }
    const headers = usageHeaders(token, false)
    const expired = expiry(tokenValue)
    if (expired !== undefined) {
      sendError(
        res,
        {
          message: 'Error validating access token: Session has expired.',
          type: 'OAuthException',
          code: 190,
          error_subcode: expired,
        },
        401,
        headers,
      )
      return
    }
    const denied = scenariosNamed('permission_missing').find(
      (s) =>
        s.opts.path !== undefined &&
        matches({ path: s.opts.path }, path) &&
        (s.opts.token === undefined || s.opts.token === tokenValue),
    )
    if (denied !== undefined) {
      const code = denied.opts.code ?? 10
      sendError(
        res,
        {
          message: `(#${String(code)}) Application does not have permission for this action`,
          type: 'OAuthException',
          code,
        },
        403,
        headers,
      )
      return
    }
    if (extra.upload !== undefined) {
      const { instagram, videoId, bytes } = extra.upload
      const answered = instagram
        ? publishing.upload(videoId, bytes ?? { offset: 0, fileSize: 0, received: 0 })
        : await facebook.upload({ ...extra.upload, tokenSubject: token.subject })
      // the file is there, its answer never arrives
      if (interrupted('answer')) res.socket?.destroy()
      else answer(res, answered, headers)
      return
    }
    const [first = '', edge, ...rest] = path.slice(1).split('/')
    const id = first === 'me' ? token.subject : first
    const owner = ownerOf(id)
    const canSee = (nodeId: string) =>
      (token.visible.includes(nodeId) ||
        (ownerOf(nodeId) !== undefined && token.visible.includes(ownerOf(nodeId) ?? ''))) &&
      !removed.has(nodeId)
    const deletedCode = deletedPosts.get(id)
    if (deletedCode !== undefined) {
      if (deletedCode === 33) sendError(res, unsupportedGet(id), 400, headers)
      else
        sendError(
          res,
          {
            message:
              "(#10) This endpoint requires the 'pages_read_engagement' permission or the 'Page Public Content Access' feature.",
            type: 'OAuthException',
            code: 10,
          },
          400,
          headers,
        )
      return
    }
    if (canSee(id) && rest.length === 0 && (owner === undefined || !removed.has(owner))) {
      const statistics = insights.handle({
        method,
        id,
        edge,
        params,
        tokenSubject: token.subject,
      })
      if (statistics !== null) {
        answer(res, statistics, headers)
        return
      }
      const published =
        (await facebook.handle({
          method,
          version,
          id,
          edge,
          params,
          tokenSubject: token.subject,
        })) ?? (await publishing.handle({ method, id, edge, params }))
      if (published !== null) {
        answer(res, withoutDeleted(published), headers)
        return
      }
    }
    // an object that is not there (deleted, or never seen by the token): as Meta answers a GET
    if (method === 'DELETE' && !canSee(id)) {
      sendError(
        res,
        { ...unsupportedGet(id), message: unsupportedGet(id).message.replace('get', 'delete') },
        400,
        headers,
      )
      return
    }
    if (method !== 'GET') {
      sendError(
        res,
        {
          message: `Unsupported ${method.toLowerCase()} request.`,
          type: 'GraphMethodException',
          code: 100,
        },
        400,
        headers,
      )
      return
    }

    if (!canSee(id) || rest.length > 0) {
      sendError(res, unsupportedGet(id), 400, headers)
      return
    }
    const lookup = (nodeId: string) => (canSee(nodeId) ? data.objects[nodeId] : undefined)
    const fields = params.has('fields') ? parseFields(params.get('fields') ?? '') : null

    if (edge === undefined) {
      const node = data.objects[id]
      if (node === undefined) sendError(res, unsupportedGet(id), 400, headers)
      else send(res, 200, renderObject(node, fields, lookup), headers)
      return
    }

    if (edge === 'permissions' && first === 'me') {
      const debug = debugDataFor(tokenValue, token) as { scopes?: string[] }
      const granted = new Set(debug.scopes ?? [])
      const all = [...new Set([...(token.debug?.scopes ?? []), ...granted])]
      send(
        res,
        200,
        {
          data: all.map((p) => ({
            permission: p,
            status: granted.has(p) ? 'granted' : 'declined',
          })),
        },
        headers,
      )
      return
    }

    const items = data.edges[`${id}/${edge}`]
    if (items === undefined) {
      sendError(
        res,
        {
          message: `(#100) Tried accessing nonexisting field (${edge})`,
          type: 'OAuthException',
          code: 100,
        },
        400,
        headers,
      )
      return
    }
    sendEdge(res, headers, { id, edge, items, fields, lookup, params, self })
  }

  /** A list of the account's posts, without the ones taken off. */
  function withoutDeleted(a: PublishingAnswer): PublishingAnswer {
    if (deletedPosts.size === 0 || !('body' in a)) return a
    const body = a.body as Record<string, unknown>
    const rows = body.data
    if (!Array.isArray(rows)) return a
    const left = (rows as { id?: string; post_id?: string }[]).filter(
      (r) => !deletedPosts.has(r.id ?? '') && !deletedPosts.has(r.post_id ?? ''),
    )
    return { ...a, body: { ...body, data: left } }
  }

  function sendEdge(
    res: ServerResponse,
    headers: Record<string, string>,
    e: {
      id: string
      edge: string
      items: EdgeItem[]
      fields: ReturnType<typeof parseFields> | null
      lookup: (id: string) => GraphObject | undefined
      params: URLSearchParams
      self: string
    },
  ) {
    const withoutToken = new Set(
      e.edge === 'accounts'
        ? scenariosNamed('page_without_token').map((s) => s.opts.pageId ?? '5000000000000002')
        : [],
    )
    const exhausted =
      e.edge === 'content_publishing_limit' &&
      scenariosNamed('quota_exhausted').some((s) => (s.opts.igUserId ?? e.id) === e.id)

    const rows: Record<string, unknown>[] = []
    let inline = false
    for (const item of e.items) {
      if (typeof item === 'string' || 'ref' in item) {
        const { ref, ...extra } =
          typeof item === 'string' ? { ref: item } : (item as { ref: string })
        const node = e.lookup(ref)
        if (node === undefined) continue
        const row: Record<string, unknown> = { ...node, ...extra }
        if (withoutToken.has(ref)) delete row.access_token
        rows.push(row)
      } else {
        inline = true
        const row = structuredClone(item)
        if (exhausted) {
          const config = row.config as { quota_total?: number } | undefined
          row.quota_usage = config?.quota_total ?? 50
        } else if (e.edge === 'content_publishing_limit' && typeof row.quota_usage === 'number')
          row.quota_usage += publishing.publishedCount(e.id)
        rows.push(row)
      }
    }
    const rendered = rows.map((row) => renderObject(row, e.fields, e.lookup))
    if (inline) {
      send(res, 200, { data: rendered }, headers)
      return
    }

    const limit = Math.max(1, Number(e.params.get('limit') ?? DEFAULT_LIMIT) || DEFAULT_LIMIT)
    const start = offsetOf(e.params.get('after') ?? undefined)
    const page = rendered.slice(start, start + limit)
    const body: Record<string, unknown> = { data: page }
    if (page.length > 0) {
      const after = cursor(start + page.length)
      const paging: Record<string, unknown> = { cursors: { before: cursor(start), after } }
      if (start + page.length < rendered.length) {
        const next = new URL(e.self)
        for (const key of ['access_token', 'appsecret_proof']) next.searchParams.delete(key)
        next.searchParams.set('after', after)
        next.searchParams.set('limit', String(limit))
        paging.next = next.toString()
      }
      body.paging = paging
    }
    if (e.params.get('summary') === 'total_count') body.summary = { total_count: rendered.length }
    send(res, 200, body, headers)
  }

  function picture(name: string, res: ServerResponse): void {
    const applies = (s: { opts: { picture?: string } }) =>
      s.opts.picture === undefined || s.opts.picture === name
    const redirect = scenariosNamed('picture_redirect').find(applies)
    if (redirect !== undefined) {
      res.writeHead(302, { location: redirect.opts.to })
      res.end()
      return
    }
    if (scenariosNamed('picture_not_image').some(applies)) {
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      res.end('<!DOCTYPE html><html><body>not a picture</body></html>')
      return
    }
    let bytes: Buffer
    try {
      bytes = readFileSync(new URL(`${name}.jpg`, PICTURES_DIR))
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('URL signature mismatch')
      return
    }
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(bytes.length) })
    res.end(bytes)
  }

  /** Graph API takes the parameters in the address, a form or JSON body alike. */
  function bodyParams(text: string, type: string | undefined): [string, string][] {
    if (text === '') return []
    if (type?.startsWith('application/json') === true) {
      try {
        const json = JSON.parse(text) as Record<string, unknown>
        return Object.entries(json).map(([k, v]) => [
          k,
          typeof v === 'string' ? v : JSON.stringify(v),
        ])
      } catch {
        return []
      }
    }
    return [...new URLSearchParams(text)]
  }

  /**
   * A `multipart/form-data` body (the cover of `/{video}/thumbnails`): a text field as it is, a
   * file as `file:<type>:<bytes>`, so the calls list what was sent without the bytes.
   */
  function multipartParams(body: Buffer, type: string): [string, string][] {
    const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(type)
    const mark = boundary?.[1] ?? boundary?.[2]
    if (mark === undefined) return []
    const delimiter = Buffer.from(`--${mark}`)
    const params: [string, string][] = []
    let at = body.indexOf(delimiter)
    while (at !== -1) {
      const next = body.indexOf(delimiter, at + delimiter.length)
      if (next === -1) break
      // each part: CRLF, its headers, an empty line, its bytes, CRLF before the next delimiter
      const part = body.subarray(at + delimiter.length + 2, next - 2)
      const split = part.indexOf('\r\n\r\n')
      if (split !== -1) {
        const headers = part.subarray(0, split).toString('utf8')
        const bytes = part.subarray(split + 4)
        const name = /name="([^"]*)"/.exec(headers)?.[1]
        const file = /filename="/.test(headers)
        const contentType = /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ?? ''
        if (name !== undefined)
          params.push([
            name,
            file ? `file:${contentType}:${String(bytes.length)}` : bytes.toString('utf8'),
          ])
      }
      at = next
    }
    return params
  }

  /** Takes one use of `upload_interrupted` at that point. */
  const interrupted = (at: 'midway' | 'answer') =>
    take(scenariosNamed('upload_interrupted').filter((s) => (s.opts.at ?? 'midway') === at))

  function receive(req: IncomingMessage, res: ServerResponse): void {
    const chunks: Buffer[] = []
    const bytesSent = req.headers.file_size !== undefined
    if (bytesSent && interrupted('midway')) {
      req.once('data', () => req.socket.destroy())
      return
    }
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const type = req.headers['content-type']
      // the bytes of a video are counted, never read as parameters
      const params = bytesSent
        ? ([['bytes', String(body.length)]] satisfies [string, string][])
        : type?.startsWith('multipart/form-data') === true
          ? multipartParams(body, type)
          : bodyParams(body.toString('utf8'), type)
      const pathname = new URL(req.url ?? '/', 'http://meta-mock.invalid').pathname
      const versioned = VERSIONED.exec(pathname)
      const delayMs =
        opts.latency === undefined || versioned === null
          ? 0
          : opts.latency(req.method ?? 'GET', versioned[2] ?? '')
      if (delayMs <= 0) {
        handle(req, res, params)
        return
      }
      const timer = setTimeout(() => {
        timers.delete(timer)
        handle(req, res, params)
      }, delayMs)
      timers.add(timer)
    })
  }

  function handle(req: IncomingMessage, res: ServerResponse, body: [string, string][]): void {
    const self = new URL(req.url ?? '/', 'http://meta-mock.invalid')
    for (const [k, v] of body) self.searchParams.set(k, v)
    origins.set(res, `http://${req.headers.host ?? 'meta-mock.invalid'}`)
    const versioned = VERSIONED.exec(self.pathname)
    const header = req.headers.authorization
    const bearer =
      header?.startsWith('Bearer ') === true ? header.slice('Bearer '.length) : undefined
    const oauth = header?.startsWith('OAuth ') === true ? header.slice('OAuth '.length) : undefined
    const queryToken = self.searchParams.get('access_token') ?? undefined
    const uploadPath = UPLOAD.exec(self.pathname)
    const version = versioned?.[1] ?? uploadPath?.[2] ?? ''
    const path =
      versioned?.[2] ??
      (uploadPath === null ? self.pathname : `/${uploadPath[1] ?? ''}/${uploadPath[3] ?? ''}`)
    const fileUrlHeader = req.headers.file_url
    calls.push({
      method: req.method ?? 'GET',
      version,
      path,
      params: {
        ...Object.fromEntries(self.searchParams),
        ...(typeof fileUrlHeader === 'string' && { file_url: fileUrlHeader }),
        ...(typeof req.headers.offset === 'string' && { offset: req.headers.offset }),
        ...(typeof req.headers.file_size === 'string' && { file_size: req.headers.file_size }),
      },
      tokenIn:
        bearer !== undefined || oauth !== undefined
          ? 'header'
          : queryToken !== undefined
            ? 'query'
            : 'none',
    })
    const upload = uploadPath
    if (upload !== null && (req.method ?? 'GET') === 'POST') {
      // rupload.facebook.com: the token in `Authorization: OAuth`; the file is the body, with
      // `offset` and `file_size`, or at the address in `file_url`
      const { file_url: fileUrl, file_size: fileSize, offset } = req.headers
      const received = Number(self.searchParams.get('bytes') ?? 0)
      const run = () => {
        void graph('POST', path, self.searchParams, oauth ?? bearer, res, self.toString(), {
          version,
          upload: {
            instagram: upload[1] === 'ig-api-upload',
            videoId: upload[3] ?? '',
            fileUrl: typeof fileUrl === 'string' ? fileUrl : null,
            bytes:
              fileSize === undefined
                ? null
                : { offset: Number(offset), fileSize: Number(fileSize), received },
          },
        }).catch(() => {
          sendError(res, { message: 'meta-mock failed', type: 'OAuthException', code: 2 }, 500)
        })
      }
      const uploadToken = data.tokens[oauth ?? bearer ?? '']
      if (!fault(path, uploadToken, res, run)) run()
      return
    }
    const pictureName = PICTURE.exec(self.pathname)?.[1]
    if (pictureName !== undefined && (req.method ?? 'GET') === 'GET') {
      // the faults apply here too (`path: '/pictures/forno.jpg'`): a CDN that fails or is slow
      const serve = () => {
        picture(pictureName, res)
      }
      if (!fault(self.pathname, undefined, res, serve)) serve()
      return
    }
    if (versioned === null) {
      sendError(
        res,
        { message: 'Unknown path components', type: 'OAuthException', code: 2500 },
        400,
      )
      return
    }
    const params = self.searchParams
    if (path === '/dialog/oauth') {
      dialog(params, res)
      return
    }
    const fullSelf = `http://${req.headers.host ?? 'meta-mock.invalid'}${self.pathname}${self.search}`
    const route = () => {
      if (path === '/oauth/access_token') exchange(params, res)
      else if (path === '/debug_token') debugToken(params, bearer ?? queryToken, res)
      else
        void graph(req.method ?? 'GET', path, params, bearer ?? queryToken, res, fullSelf, {
          version,
        }).catch(() => {
          sendError(res, { message: 'meta-mock failed', type: 'OAuthException', code: 2 }, 500)
        })
    }
    const token = data.tokens[bearer ?? queryToken ?? '']
    if (!fault(path, token, res, route)) route()
  }

  const server = createServer(receive)
  await new Promise<void>((resolve) =>
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', resolve),
  )
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${String(port)}`,
    scenario<N extends ScenarioName>(name: N, ...args: ScenarioArgs<N>) {
      if (name === 'default') {
        data = fresh()
        active = []
        removed.clear()
        deletedPosts.clear()
        codes.clear()
        publishing.reset()
        facebook.reset()
        return
      }
      const opts = (args[0] ?? {}) as ScenarioOptions[N]
      if (name === 'asset_removed') removed.add((opts as ScenarioOptions['asset_removed']).id)
      if (name === 'post_deleted') {
        const { id, code = 33 } = opts as ScenarioOptions['post_deleted']
        deletedPosts.set(id, code)
        return
      }
      if (name === 'post_restored') {
        deletedPosts.delete((opts as ScenarioOptions['post_restored']).id)
        return
      }
      if (name === 'media_url_changed') {
        const { id, url } = opts as ScenarioOptions['media_url_changed']
        publishing.movePicture(id, url)
        return
      }
      if (name === 'picture_changed') {
        const { id, picture: next = 'forno-nuova' } = opts as ScenarioOptions['picture_changed']
        const node = data.objects[id]
        const url = `${SELF_PLACEHOLDER}/pictures/${next}.jpg?oh=0a0a&oe=6B00`
        if (node !== undefined) {
          if ('profile_picture_url' in node) node.profile_picture_url = url
          else node.picture = { data: { url } }
        }
        return
      }
      const times =
        (opts as { times?: number }).times ??
        (name === 'publish_timeout_but_created' ? 1 : undefined)
      active.push({ name, opts, remaining: times ?? Infinity } as ActiveScenario)
    },
    calls: () => calls.map((c) => ({ ...c, params: { ...c.params } })),
    async stop() {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      calls = []
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) =>
        server.close((err) => {
          if (err) reject(err)
          else resolve()
        }),
      )
    },
  }
}
