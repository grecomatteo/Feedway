import { randomBytes } from 'node:crypto'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startTestDatabase } from '@app/infrastructure/testing'
import type { TestDatabase } from '@app/infrastructure/testing'
import { freePort, startWeb } from './helpers.js'

let tdb: TestDatabase
let env: Record<string, string>

beforeAll(async () => {
  tdb = await startTestDatabase()
  env = {
    DATABASE_URL: tdb.runtimeUrl,
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
    PANEL_URL: 'http://localhost:3000',
  }
}, 300_000)

afterAll(async () => {
  await tdb.stop()
})

/** Another test file's server, or its free-port pick, holding a port. */
async function holdPort(): Promise<{ port: number; release(): Promise<void> }> {
  const port = await freePort()
  const sockets = new Set<Socket>()
  // it takes the connections and never answers them
  const server: Server = createServer((socket) => {
    sockets.add(socket)
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    port,
    release: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => {
          resolve()
        })
      }),
  }
}

test('a panel port already taken is told at once, not after a minute', async () => {
  const held = await holdPort()
  const started = Date.now()
  await expect(startWeb(env, { port: held.port })).rejects.toThrow('a port was taken')
  expect(Date.now() - started).toBeLessThan(30_000)
  await held.release()
}, 60_000)

test('a public port already taken is told at once, not after a minute', async () => {
  const held = await holdPort()
  const started = Date.now()
  await expect(
    startWeb({
      ...env,
      PUBLIC_URL: 'https://pubblico.example.test',
      PUBLIC_PORT: String(held.port),
    }),
  ).rejects.toThrow('a port was taken')
  expect(Date.now() - started).toBeLessThan(30_000)
  await held.release()
}, 60_000)

test('a port held by a server that answers the health check is still told taken', async () => {
  const port = await freePort()
  // another test file's server: it answers, but against another database
  const other = createHttpServer((_req, res) => {
    res.end('{"status":"ok"}')
  })
  await new Promise<void>((resolve) => other.listen(port, '127.0.0.1', resolve))
  await expect(startWeb(env, { port })).rejects.toThrow('a port was taken')
  other.closeAllConnections()
  await new Promise<void>((resolve) => {
    other.close(() => {
      resolve()
    })
  })
}, 60_000)

test('ports picked free start the server and stop it', async () => {
  const web = await startWeb({ ...env, PUBLIC_URL: 'https://pubblico.example.test' })
  expect((await fetch(web.url('/api/health'))).ok).toBe(true)
  expect((await fetch(web.publicUrl('/robots.txt'))).ok).toBe(true)
  await web.stop()
  await expect(fetch(web.url('/api/health'))).rejects.toThrow()
}, 120_000)
