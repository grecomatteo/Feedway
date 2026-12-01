import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// pg_dump refuses a server newer than itself: the image's client and the compose's server move
// together (plan 11, Renovate's Postgres PRs). A bump of one alone fails here, before a night
// without a backup.

const root = join(import.meta.dirname, '../../../..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

test("the image's pg_dump has the same major version as the compose's Postgres", () => {
  const server = /image: postgres:(\d+)-/.exec(read('docker/compose.yml'))?.[1]
  const dockerfile = read('docker/Dockerfile')
  const client = /postgresql-client-(\d+)/.exec(dockerfile)?.[1]
  expect(server).toBeDefined()
  expect(client).toBe(server)
  expect(dockerfile).toContain(`/usr/lib/postgresql/${String(server)}/bin`)
  const testing = read('packages/infrastructure/src/testing/test-database.ts')
  expect(testing).toContain(`'postgres:${String(server)}-alpine'`)
})
