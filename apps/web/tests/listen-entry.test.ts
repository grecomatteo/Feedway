import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import {
  ENTRY_IDLE_MS,
  ENTRY_SERVER_OPTIONS,
  ENTRY_SHORT_REQUEST_MS,
  withShortRequests,
} from '../server/utils/listen-entry-options.ts'

// The public entries take the client's upload page (test of 0.19.0, 2.2.9): a piece of 16 MiB
// from a phone on a weak line must arrive whole. Node cuts a request that is not received in
// `requestTimeout` with a 408, even while its bytes keep coming: 30 s asked for 4.5 Mbit/s.

/** The upload page's piece (render.ts, PIECE). */
const PIECE_BYTES = 16 * 1024 * 1024

test('a piece of the upload page is not cut on a line of 1 Mbit/s', () => {
  const seconds = (PIECE_BYTES * 8) / 1_000_000
  expect(ENTRY_SERVER_OPTIONS.requestTimeout).toBeGreaterThan(seconds * 1000)
})

test('a client that stops sending still lets go of its socket within a minute', () => {
  expect(ENTRY_IDLE_MS).toBeLessThanOrEqual(60_000)
  expect(ENTRY_SERVER_OPTIONS.headersTimeout).toBeLessThanOrEqual(20_000)
})

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

/** A request that sends one byte of its body and then nothing: closed, or still open. */
async function slowSender(
  method: string,
  path: string,
  waitMs: number,
): Promise<'closed' | 'open'> {
  server = createServer(
    withShortRequests((req, res) => {
      req.resume()
      req.on('end', () => res.end('ok'))
    }, 100),
  )
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return new Promise((resolve) => {
    const req = request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: { 'content-length': '10' },
    })
    req.on('error', () => {
      resolve('closed')
    })
    req.write('x')
    setTimeout(() => {
      resolve(req.socket?.destroyed ? 'closed' : 'open')
      req.destroy()
    }, waitMs)
  })
}

test('a slow sender is let go in a short time, but for a file to an upload link (review 0.20.0)', async () => {
  expect(ENTRY_SHORT_REQUEST_MS).toBeLessThanOrEqual(30_000)
  expect(await slowSender('POST', '/share/abc/password', 400)).toBe('closed')
  expect(await slowSender('PUT', '/carica/tok3n/file', 400)).toBe('open')
})
