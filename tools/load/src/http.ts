import type { ReadsResult } from './stats.ts'

// The panel as a browser calls it: sign-in with a password, then the calendar's reads with the
// session cookie, many at once (plan 11 Task 6). The server time comes from `Server-Timing`.

export interface Session {
  panelUrl: URL
  cookie: string
}

const SERVER_TIMING = /(?:^|,)\s*app;dur=(\d+(?:\.\d+)?)/

/** The `app` duration of a `Server-Timing` header; null without it. */
export function serverTimingOf(header: string | null): number | null {
  if (header === null) return null
  const hit = SERVER_TIMING.exec(header)
  return hit === null ? null : Number(hit[1])
}

export async function signIn(panelUrl: URL, email: string, password: string): Promise<Session> {
  const res = await fetch(new URL('/api/auth/sign-in/email', panelUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: panelUrl.origin,
      'x-app-request': '1',
    },
    body: JSON.stringify({ email, password }),
  })
  if (res.status !== 200) throw new Error(`sign-in answered ${String(res.status)}`)
  const cookies = res.headers.getSetCookie().map((line) => {
    const [pair = ''] = line.split(';')
    const at = pair.indexOf('=')
    return { name: pair.slice(0, at), value: pair.slice(at + 1) }
  })
  if (cookies.length === 0) throw new Error('sign-in gave no cookie')
  return { panelUrl, cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') }
}

export interface View {
  name: string
  path: string
}

/**
 * Keeps `concurrency` requests going for `durationMs`, cycling through the views; every answer
 * counts, with its server time, and every failure by status.
 */
export async function readCalendar(
  session: Session,
  views: readonly View[],
  opts: { concurrency: number; durationMs: number },
): Promise<ReadsResult> {
  const result: ReadsResult = {
    serverMs: Object.fromEntries(views.map((v) => [v.name, []])),
    failures: {},
  }
  const until = Date.now() + opts.durationMs
  let next = 0
  const fail = (key: string) => {
    result.failures[key] = (result.failures[key] ?? 0) + 1
  }
  const lane = async () => {
    while (Date.now() < until) {
      const view = views[next % views.length]
      next += 1
      if (view === undefined) return
      try {
        const res = await fetch(new URL(view.path, session.panelUrl), {
          headers: { cookie: session.cookie, 'x-app-request': '1', accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        })
        await res.arrayBuffer()
        const ms = serverTimingOf(res.headers.get('server-timing'))
        if (res.status !== 200) fail(String(res.status))
        else if (ms === null) fail('senza Server-Timing')
        else result.serverMs[view.name]?.push(ms)
      } catch {
        fail('0')
      }
    }
  }
  await Promise.all(Array.from({ length: opts.concurrency }, lane))
  return result
}
