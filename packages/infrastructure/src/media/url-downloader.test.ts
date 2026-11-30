import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { DownloadError } from '@app/application'
import {
  createUrlDownloader,
  fileNameOf,
  isPublicAddress,
  type ResolvedAddress,
} from './url-downloader.js'

// A local server plays the internet: the names `*.test` resolve to it only through the resolver
// the test gives, and only 127.0.0.1 is allowed besides the public addresses.

let server: Server
let port = 0
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const seen: { host: string | undefined; cookie: string | undefined; ua: string | undefined }[] = []

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ host: req.headers.host, cookie: req.headers.cookie, ua: req.headers['user-agent'] })
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/photo.jpg') {
      res.setHeader('content-length', JPEG.length)
      res.end(JPEG)
    } else if (url.pathname === '/chunked') {
      res.write(Buffer.alloc(600))
      res.end(Buffer.alloc(600))
    } else if (url.pathname === '/slow') {
      res.write(Buffer.alloc(10))
      // never ends
    } else if (url.pathname.startsWith('/to/')) {
      // only to the fixed places of this test, never to an address a request names
      const target = redirects()[url.pathname.slice('/to/'.length)]
      res.statusCode = target === undefined ? 404 : 302
      if (target !== undefined) res.setHeader('location', target)
      res.end()
    } else if (url.pathname === '/named') {
      res.setHeader('content-disposition', `attachment; filename*=UTF-8''forno%20luce.jpg`)
      res.end(JPEG)
    } else {
      res.statusCode = 404
      res.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

const names: Record<string, ResolvedAddress[]> = {
  'good.test': [{ address: '127.0.0.1', family: 4 }],
  'private.test': [{ address: '10.0.0.7', family: 4 }],
  'mixed.test': [
    { address: '127.0.0.1', family: 4 },
    { address: '192.168.1.1', family: 4 },
  ],
  'metadata.test': [{ address: '169.254.169.254', family: 4 }],
}

function downloader(resolve?: (host: string) => Promise<ResolvedAddress[]>) {
  return createUrlDownloader({
    allowPlainHttpForTests: true,
    isAllowedAddress: (a) => a === '127.0.0.1' || isPublicAddress(a),
    resolve: resolve ?? ((host) => Promise.resolve(names[host] ?? [])),
  })
}

const at = (host: string, path: string) => `http://${host}:${String(port)}${path}`

/** Where `/to/<name>` sends: built here from the port, so the fake server redirects nowhere else. */
function redirects(): Record<string, string> {
  return {
    photo: at('good.test', '/photo.jpg'),
    private: at('private.test', '/photo.jpg'),
    metadata: 'http://169.254.169.254/latest/',
    file: 'file:///etc/passwd',
    hop1: at('good.test', '/to/photo'),
    hop2: at('good.test', '/to/hop1'),
    hop3: at('good.test', '/to/hop2'),
  }
}
const opts = { maxBytes: 1000, timeoutMs: 2000 }

async function read(body: AsyncIterable<Uint8Array>) {
  const parts: Uint8Array[] = []
  for await (const p of body) parts.push(p)
  return Buffer.concat(parts)
}

async function refusal(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(DownloadError)
  return (error as DownloadError).code
}

test('private, local, shared and service addresses are not public', () => {
  for (const a of [
    '10.1.2.3',
    '127.0.0.1',
    '172.20.0.1',
    '192.168.0.10',
    '169.254.169.254',
    '100.100.1.1',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:10.0.0.1',
    '::ffff:127.0.0.1',
    '::127.0.0.1',
    '::ffff:0:a00:1',
    '64:ff9b::a00:1',
    '2002:a00:1::1',
    'not an ip',
  ])
    expect(isPublicAddress(a), a).toBe(false)
  for (const a of ['8.8.8.8', '151.101.1.1', '2a00:1450:4002:80a::200e'])
    expect(isPublicAddress(a), a).toBe(true)
})

test('a file from a public address, with no cookie and only a plain user agent', async () => {
  seen.length = 0
  const file = await downloader().open(at('good.test', '/photo.jpg'), opts)
  expect(file.contentLength).toBe(JPEG.length)
  expect(file.fileName).toBe('photo.jpg')
  expect(file.host).toBe('good.test')
  expect(await read(file.body)).toEqual(JPEG)
  // the TLS and HTTP name stays the host's, the connection goes to the address checked
  expect(seen[0]).toEqual({ host: `good.test:${String(port)}`, cookie: undefined, ua: 'Feedway' })
})

test('only https in production: http, credentials and other ports are refused', async () => {
  const real = createUrlDownloader({ resolve: (h) => Promise.resolve(names[h] ?? []) })
  expect(await refusal(real.open('http://good.test/photo.jpg', opts))).toBe('URL_NOT_ALLOWED')
  expect(await refusal(real.open('https://a:b@good.test/photo.jpg', opts))).toBe('URL_NOT_ALLOWED')
  expect(await refusal(real.open('https://good.test:8443/photo.jpg', opts))).toBe('URL_NOT_ALLOWED')
  expect(await refusal(real.open('file:///etc/passwd', opts))).toBe('URL_NOT_ALLOWED')
  expect(await refusal(real.open('not a url', opts))).toBe('URL_NOT_ALLOWED')
})

test('a name or an address that leads to a private one is refused before connecting', async () => {
  seen.length = 0
  const d = downloader()
  expect(await refusal(d.open(at('private.test', '/photo.jpg'), opts))).toBe('ADDRESS_NOT_ALLOWED')
  expect(await refusal(d.open(at('metadata.test', '/'), opts))).toBe('ADDRESS_NOT_ALLOWED')
  // one private address among the answers is enough
  expect(await refusal(d.open(at('mixed.test', '/photo.jpg'), opts))).toBe('ADDRESS_NOT_ALLOWED')
  expect(await refusal(d.open(`http://10.0.0.1:${String(port)}/`, opts))).toBe(
    'ADDRESS_NOT_ALLOWED',
  )
  expect(await refusal(d.open(`http://[::1]:${String(port)}/`, opts))).toBe('ADDRESS_NOT_ALLOWED')
  expect(seen).toHaveLength(0)
})

test('a redirect is checked as the first address, at most 3', async () => {
  const d = downloader()
  const ok = await d.open(at('good.test', '/to/photo'), opts)
  expect(await read(ok.body)).toEqual(JPEG)
  // to a private address, as Location
  expect(await refusal(d.open(at('good.test', '/to/private'), opts))).toBe('ADDRESS_NOT_ALLOWED')
  expect(await refusal(d.open(at('good.test', '/to/metadata'), opts))).toBe('ADDRESS_NOT_ALLOWED')
  // to another scheme
  expect(await refusal(d.open(at('good.test', '/to/file'), opts))).toBe('URL_NOT_ALLOWED')
  // three in a row are followed, four are not
  expect(await read((await d.open(at('good.test', '/to/hop2'), opts)).body)).toEqual(JPEG)
  expect(await refusal(d.open(at('good.test', '/to/hop3'), opts))).toBe('TOO_MANY_REDIRECTS')
})

test('a DNS that changes its answer after the check reaches nothing new', async () => {
  let calls = 0
  const d = downloader(() => {
    calls += 1
    // public at the check; private at any later lookup, which must never happen
    return Promise.resolve([{ address: calls === 1 ? '127.0.0.1' : '10.0.0.9', family: 4 }])
  })
  const file = await d.open(at('rebind.test', '/photo.jpg'), opts)
  expect(await read(file.body)).toEqual(JPEG)
  expect(calls).toBe(1)
})

test('too large, declared or not, and too slow', async () => {
  const d = downloader()
  expect(
    await refusal(d.open(at('good.test', '/photo.jpg'), { maxBytes: 4, timeoutMs: 2000 })),
  ).toBe('FILE_TOO_LARGE')
  const chunked = await d.open(at('good.test', '/chunked'), opts)
  expect(chunked.contentLength).toBeNull()
  expect(await refusal(read(chunked.body))).toBe('FILE_TOO_LARGE')
  const slow = await d.open(at('good.test', '/slow'), { maxBytes: 1000, timeoutMs: 200 })
  expect(await refusal(read(slow.body))).toBe('DOWNLOAD_TIMEOUT')
})

test('a name server that never answers is a timeout too', async () => {
  const d = downloader(() => new Promise<ResolvedAddress[]>(() => undefined))
  expect(
    await refusal(d.open(at('hang.test', '/photo.jpg'), { maxBytes: 1000, timeoutMs: 100 })),
  ).toBe('DOWNLOAD_TIMEOUT')
})

test('close() ends a download left unread', async () => {
  const slow = await downloader().open(at('good.test', '/slow'), opts)
  slow.close()
  // ended at once, not at its 2 s timer
  const ended = await Promise.race([
    read(slow.body).then(
      () => 'ended',
      () => 'ended',
    ),
    new Promise((resolve) => setTimeout(resolve, 500, 'still open')),
  ])
  expect(ended).toBe('ended')
})

test('a server error is a failed download', async () => {
  expect(await refusal(downloader().open(at('good.test', '/missing'), opts))).toBe(
    'DOWNLOAD_FAILED',
  )
  expect(await refusal(downloader().open(at('unknown.test', '/'), opts))).toBe('DOWNLOAD_FAILED')
})

test('the name comes from Content-Disposition, else from the path', async () => {
  const file = await downloader().open(at('good.test', '/named'), opts)
  expect(file.fileName).toBe('forno luce.jpg')
  await read(file.body)
  expect(fileNameOf('attachment; filename="a b.png"', new URL('https://x/y'))).toBe('a b.png')
  expect(fileNameOf(undefined, new URL('https://x/download?id=1'))).toBeNull()
})
