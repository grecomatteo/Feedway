import { expect, test } from 'vitest'
import { ENTRY_SERVER_OPTIONS, ENTRY_IDLE_MS } from '../server/utils/listen-entry-options.ts'

// The public entries take the client's upload page (prova 0.19.0, 2.2.9): a piece of 16 MiB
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
