const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Requests that change something with the panel's session must come from the panel itself
 * (spec §15.3): same origin (the one of the entry it came in by, ADR 029), the `X-App-Request: 1` header, which a cross-site form cannot send,
 * and, when the browser sends fetch metadata, `Sec-Fetch-Site: same-origin` (a sibling subdomain
 * is `same-site`).
 */
export default defineEventHandler((event) => {
  const path = event.path
  if (!path.startsWith('/api/auth/') && !path.startsWith('/api/v1/')) return
  if (SAFE_METHODS.has(event.method)) return
  // a personal token (plan 10 Task M9): no session is read for it (20.session), and a browser
  // never adds a Bearer header by itself, nor to a cross-site request without a preflight, which
  // we never allow
  if (path.startsWith('/api/v1/') && bearerOf(event) !== undefined) return
  const origin = getRequestHeader(event, 'origin')
  const site = getRequestHeader(event, 'sec-fetch-site')
  if (
    origin === panelOriginOf(event) &&
    getRequestHeader(event, 'x-app-request') === '1' &&
    (site === undefined || site === 'same-origin')
  )
    return
  return sendApiError(event, new HttpProblem('FORBIDDEN', { message: CSRF_MESSAGE }))
})
