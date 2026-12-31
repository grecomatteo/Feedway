import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createFunnelProbe, createMediaHostProbe } from './media-host-probe.js'

// The probe asks each public address of the files' host by itself, with the host's name.

const NAME = 'media.example.ts.net'
let server: Server
let dir: string
let ca: string
let port = 0
const asked: (string | undefined)[] = []
let status = 200

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'probe-'))
  const key = join(dir, 'k.pem')
  const cert = join(dir, 'c.pem')
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
      ...['-days', '1', '-subj', `/CN=${NAME}`, '-addext', `subjectAltName=DNS:${NAME}`],
      ...['-keyout', key, '-out', cert],
    ],
    { stdio: 'ignore' },
  )
  ca = readFileSync(cert, 'utf8')
  server = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
    asked.push(`${req.headers.host ?? ''}${req.url ?? ''}`)
    res.writeHead(status).end('User-agent: *')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  rmSync(dir, { recursive: true, force: true })
})

const probe = (addresses: string[] | null) =>
  createMediaHostProbe(new URL(`https://${NAME}:${String(port)}`), {
    addresses: () => Promise.resolve(addresses),
    ca,
  })

test('one address of the two takes no connection: only that one is not ok', async () => {
  // nobody listens on 127.0.0.2: the server is on 127.0.0.1 alone
  expect(await probe(['127.0.0.1', '127.0.0.2']).measure()).toEqual([
    { address: '127.0.0.1', ok: true },
    { address: '127.0.0.2', ok: false },
  ])
  expect(asked).toEqual([`${NAME}:${String(port)}/robots.txt`])
})

test('an answer that is not a 200, or a certificate of another name, is not ok', async () => {
  status = 502
  expect(await probe(['127.0.0.1']).measure()).toEqual([{ address: '127.0.0.1', ok: false }])
  status = 200
  const other = createMediaHostProbe(new URL(`https://altro.ts.net:${String(port)}`), {
    addresses: () => Promise.resolve(['127.0.0.1']),
    ca,
  })
  expect(await other.measure()).toEqual([{ address: '127.0.0.1', ok: false }])
})

test('an answer that never comes to a response (a 101) ends the round all the same', async () => {
  status = 101
  expect(await probe(['127.0.0.1']).measure()).toEqual([{ address: '127.0.0.1', ok: false }])
  status = 200
})

test('no address is an answer; a resolver that cannot be asked is not', async () => {
  expect(await probe([]).measure()).toEqual([])
  expect(await probe(null).measure()).toBeNull()
})

test('only a Funnel name over https is measured', () => {
  expect(createFunnelProbe(new URL('https://vps.tail1.ts.net'))).not.toBeNull()
  expect(createFunnelProbe(new URL('https://media.esempio.it'))).toBeNull()
  expect(createFunnelProbe(new URL('http://vps.tail1.ts.net'))).toBeNull()
  expect(createFunnelProbe(null)).toBeNull()
})
