import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { apiRoutes } from '@app/contracts'

// A route a personal token may call (plan 10 Task M9) hands its use case the request as the
// route context gives it (`request`): the activity log then says «via API, con <token>». A route
// that built `{ ip }` itself would record the token's actions as the panel's.

const API_DIR = fileURLToPath(new URL('../server/api/v1/', import.meta.url))

/** The route file Nitro serves the contract from: `{param}` is `[param]`, `index` for a folder. */
function routeFile(path: string, method: string): string {
  const parts = path.replace('/api/v1/', '').replace(/\{(\w+)\}/g, '[$1]')
  const m = method.toLowerCase()
  const direct = `${API_DIR}${parts}.${m}.ts`
  return existsSync(direct) ? direct : `${API_DIR}${parts}/index.${m}.ts`
}

test.each(apiRoutes.filter((r) => r.token !== undefined).map((r) => [r.method, r.path] as const))(
  '%s %s passes the request, never `{ ip }`',
  (method, path) => {
    const source = readFileSync(routeFile(path, method), 'utf8')
    expect(source).not.toMatch(/\{\s*ip\s*\}/)
    expect(source).not.toMatch(/\bsession\b/)
  },
)
