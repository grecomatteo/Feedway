import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, test } from 'vitest'

// Every route the panel's server has sits in a test battery (plan 11 Task 9, security review
// 1.0, 2.1). The files under `server/api/v1` are the contracts, and `openapi.int.test.ts` ties
// each to one (the access matrix and the battery without a session read the contracts). Any
// other file under `server/api` or `server/routes` must be listed here, with the test that
// checks who may call it: a new one fails this test until someone writes that down.

const server = join(import.meta.dirname, '../server')
const tests = import.meta.dirname

/** The route's file, relative to `server/`, and the test that covers it, with what it says. */
const OUTSIDE_CONTRACTS: Record<string, { test: string; says: string }> = {
  'api/[...path].ts': { test: 'api/health.int.test.ts', says: '/api/nessuna-rotta' },
  'api/auth/[...all].ts': { test: 'api/http-layer.int.test.ts', says: '/api/auth/' },
  'api/health.get.ts': { test: 'api/health.int.test.ts', says: "'/api/health'" },
  'api/ready.get.ts': { test: 'api/health.int.test.ts', says: "'/api/ready'" },
  // only with APP_TEST_ROUTES=1 and NODE_ENV=test (packages/config)
  'api/__test/throw.get.ts': { test: 'api/health.int.test.ts', says: '/api/__test/throw' },
  'api/__test/orgs/[org]/actor.get.ts': {
    test: 'api/http-layer.int.test.ts',
    says: '/api/__test/orgs/',
  },
  'routes/__test/client-ip.get.ts': { test: 'api/tunnel.int.test.ts', says: '/__test/client-ip' },
  'routes/__test/fail.get.ts': { test: 'api/http-layer.int.test.ts', says: '/__test/fail' },
  'routes/stampa/[org]/[slug]/index.get.ts': {
    test: 'api/cross-organization.int.test.ts',
    says: '/stampa/',
  },
  'routes/stampa/[org]/[slug]/piano.get.ts': {
    test: 'api/cross-organization.int.test.ts',
    says: '/piano',
  },
  'routes/stampa/[org]/[slug]/report.get.ts': {
    test: 'api/cross-organization.int.test.ts',
    says: '/report',
  },
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

const routeFiles = [...files(join(server, 'api')), ...files(join(server, 'routes'))]
  .map((file) => relative(server, file))
  .filter((file) => !file.startsWith('api/v1/'))
  .sort()

test('every route outside the contracts is listed with the test that covers it', () => {
  expect(routeFiles).toEqual(Object.keys(OUTSIDE_CONTRACTS).sort())
})

test.each(Object.entries(OUTSIDE_CONTRACTS))('%s has its test', (_, { test: file, says }) => {
  const path = join(tests, file)
  expect(existsSync(path)).toBe(true)
  expect(readFileSync(path, 'utf8')).toContain(says)
})

test('the contracts are tied to their files by the OpenAPI test', () => {
  expect(readFileSync(join(tests, 'api/openapi.int.test.ts'), 'utf8')).toContain(
    "test('every api file is registered'",
  )
})
