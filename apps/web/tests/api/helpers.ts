import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

const webDir = fileURLToPath(new URL('../../', import.meta.url))

export const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await sleep(200)
  }
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => {
        resolve(port)
      })
    })
  })
}

export interface RunningWeb {
  url(path: string): string
  /** On the public entry (its own port, plan 04 Task 11); only with PUBLIC_URL. */
  publicUrl(path: string): string
  /** On the tunnel's entries (ADR 029); only with MEDIA_URL on another name than PUBLIC_URL. */
  panelTunnelUrl(path: string): string
  publicTunnelUrl(path: string): string
  /** The server's MEDIA_ROOT: where its stored files land. */
  mediaRoot: string
  /** Everything the server wrote so far (its log lines), also echoed to this process. */
  output(): string
  stop(): Promise<void>
}

/** Builds the production server unless a build is already there. */
export function buildWebOnce(): void {
  if (!existsSync(`${webDir}.output/server/index.mjs`)) {
    execFileSync('pnpm', ['exec', 'nuxt', 'build'], { cwd: webDir, stdio: 'inherit' })
  }
}

/** Tries to start the server when a port picked free was taken first: three times at most. */
const START_ATTEMPTS = 3

/**
 * Builds the app once and starts the production server against the given database.
 * Ports not given are picked free, and that leaves a gap: between the pick and the server's
 * listen, another test file running in parallel can take the same port (its own pick or
 * server). The server then never answers; this starts it again on new ports instead.
 */
export async function startWeb(
  env: Record<string, string>,
  opts: { port?: number } = {},
): Promise<RunningWeb> {
  buildWebOnce()
  const portsGiven = opts.port !== undefined || env['PUBLIC_PORT'] !== undefined
  for (let attempt = 1; ; attempt++) {
    const started = await startWebOnce(env, opts)
    if (started.web) return started.web
    if (!started.portTaken || portsGiven || attempt >= START_ATTEMPTS) {
      throw new Error(`the test server did not start: ${started.reason}`)
    }
  }
}

type StartAttempt =
  | { web: RunningWeb; portTaken?: never; reason?: never }
  | { web?: never; portTaken: boolean; reason: string }

async function startWebOnce(
  env: Record<string, string>,
  opts: { port?: number },
): Promise<StartAttempt> {
  const port = opts.port ?? (await freePort())
  // the public entry listens only with PUBLIC_URL, on a port of its own
  const publicPort = env['PUBLIC_URL'] ? (env['PUBLIC_PORT'] ?? String(await freePort())) : null
  // the tunnel's entries listen only with a domain's setup (ADR 029)
  const tunnel =
    env['PUBLIC_URL'] !== undefined &&
    env['MEDIA_URL'] !== undefined &&
    new URL(env['MEDIA_URL']).origin !== new URL(env['PUBLIC_URL']).origin
  const panelTunnelPort = tunnel ? String(await freePort()) : null
  const publicTunnelPort = tunnel ? String(await freePort()) : null
  // each server its own folder: /media is the container's volume
  const mediaRoot = mkdtempSync(join(tmpdir(), 'web-media-'))
  const child: ChildProcess = spawn('node', [`${webDir}.output/server/index.mjs`], {
    cwd: webDir,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      APP_TEST_ROUTES: '1',
      MEDIA_ROOT: mediaRoot,
      PORT: String(port),
      HOST: '127.0.0.1',
      ...env,
      ...(publicPort === null ? {} : { PUBLIC_PORT: publicPort }),
      ...(panelTunnelPort === null ? {} : { PANEL_TUNNEL_PORT: panelTunnelPort }),
      ...(publicTunnelPort === null ? {} : { PUBLIC_TUNNEL_PORT: publicTunnelPort }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  let exited = false
  const exit = new Promise<void>((resolve) => {
    child.once('exit', () => {
      exited = true
      resolve()
    })
  })
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8')
    process.stdout.write(chunk)
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8')
    process.stderr.write(chunk)
  })
  const stop = async (signal: NodeJS.Signals = 'SIGTERM') => {
    if (!exited) child.kill(signal)
    await exit
  }
  const base = `http://127.0.0.1:${String(port)}`
  const publicBase = publicPort === null ? null : `http://127.0.0.1:${publicPort}`
  const panelTunnelBase = panelTunnelPort === null ? null : `http://127.0.0.1:${panelTunnelPort}`
  const publicTunnelBase = publicTunnelPort === null ? null : `http://127.0.0.1:${publicTunnelPort}`
  // whoever holds a taken port may accept and never answer
  const answers = (url: string) =>
    fetch(url, { signal: AbortSignal.timeout(2_000) }).then(
      (r) => r.ok,
      () => false,
    )
  // the panel's listener logs a port taken and stays up without listening; the public one exits
  const failed = () => exited || output.includes('EADDRINUSE')
  const up = async (url: string) => {
    const deadline = Date.now() + 60_000
    while (!(await answers(url))) {
      if (failed()) return false
      if (Date.now() > deadline) return false
      await sleep(200)
    }
    return true
  }
  // an answer alone may come from another test file's server holding the port: only the
  // child's own lines say it listens there
  const logged = async (line: string) => {
    const deadline = Date.now() + 10_000
    while (!output.includes(line)) {
      if (failed() || Date.now() > deadline) return false
      await sleep(50)
    }
    return !failed()
  }
  const ready =
    (await up(`${base}/api/health`)) &&
    (await logged(`Listening on ${base}`)) &&
    (publicBase === null ||
      ((await up(`${publicBase}/robots.txt`)) &&
        (await logged(`"port":${publicPort ?? ''},"msg":"public host listening"`)))) &&
    (!tunnel ||
      ((await logged(`"port":${publicTunnelPort ?? ''},"msg":"public host listening"`)) &&
        (await logged(`"port":${panelTunnelPort ?? ''},"msg":"panel tunnel listening"`))))
  if (!ready) {
    const portTaken = output.includes('EADDRINUSE')
    const reason = portTaken ? 'a port was taken' : failed() ? 'it exited' : 'no answer in 60 s'
    // a server that never listened does not close gracefully: nothing of it to keep
    await stop('SIGKILL')
    rmSync(mediaRoot, { recursive: true, force: true })
    return { portTaken, reason }
  }
  return {
    web: {
      url: (path) => `${base}${path}`,
      publicUrl(path) {
        if (publicBase === null) throw new Error('started without PUBLIC_URL')
        return `${publicBase}${path}`
      },
      panelTunnelUrl(path) {
        if (panelTunnelBase === null) throw new Error('started without a domain')
        return `${panelTunnelBase}${path}`
      },
      publicTunnelUrl(path) {
        if (publicTunnelBase === null) throw new Error('started without a domain')
        return `${publicTunnelBase}${path}`
      },
      mediaRoot,
      output: () => output,
      stop: () => stop(),
    },
  }
}

export interface CallOptions {
  cookie?: string | undefined
  origin?: string
  omitAppHeader?: boolean
  headers?: Record<string, string>
}

/** Requests as the panel sends them: its origin and the `X-App-Request` header, unless told otherwise. */
export function panelClient(web: RunningWeb, panel: string) {
  return function call(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    opts: CallOptions = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { origin: opts.origin ?? panel, ...opts.headers }
    if (!opts.omitAppHeader) headers['x-app-request'] = '1'
    // a form carries its own multipart type and boundary; bytes go as they are
    const form = body instanceof FormData
    const bytes = body instanceof Uint8Array
    if (bytes) headers['content-type'] ??= 'application/octet-stream'
    else if (body !== undefined && !form) headers['content-type'] ??= 'application/json'
    if (opts.cookie !== undefined) headers['cookie'] = opts.cookie
    return fetch(web.url(path), {
      method,
      headers,
      body:
        body === undefined
          ? null
          : bytes
            ? new Uint8Array(body)
            : form || typeof body === 'string'
              ? body
              : JSON.stringify(body),
      redirect: 'manual',
    })
  }
}

/** `name=value` of the session cookie a response sets, if any. */
export const sessionCookieOf = (r: Response) =>
  r.headers
    .getSetCookie()
    .find((c) => c.startsWith('__Host-session='))
    ?.split(';')[0]
