import { lookup as dnsLookup } from 'node:dns/promises'
import type { IncomingMessage } from 'node:http'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { DownloadError, type DownloadedFile, type UrlDownloader } from '@app/application'

// The download from an address (spec agenti e MCP §8.6): the name is resolved once, every address
// it gives must be public, and the connection goes to that address (the TLS name stays the
// host's), so a DNS that changes its answer between the check and the connection reaches nothing
// new. Each redirect is checked the same way, at most 3. No cookie, no credentials, no header of
// ours besides a plain user agent.

const MAX_REDIRECTS = 3
const REDIRECTS = new Set([301, 302, 303, 307, 308])

/** Private, local, shared, documentation, multicast and reserved ranges (RFC 6890 and after). */
const NOT_PUBLIC_V4 = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT, Tailscale's addresses included
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, the clouds' metadata service included
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  NOT_PUBLIC_V4.addSubnet(net, prefix, 'ipv4')
// apart: a BlockList matches an IPv4 address against the IPv4-mapped IPv6 ranges too
const NOT_PUBLIC_V6 = new BlockList()
for (const [net, prefix] of [
  ['::', 96], // unspecified, loopback and the old IPv4-compatible form (`::127.0.0.1`)
  ['::ffff:0:0', 96], // an IPv4 address written as IPv6: any of the above
  ['::ffff:0:0:0', 96], // IPv4-translated (SIIT)
  ['64:ff9b::', 96], // NAT64: it may lead to a private IPv4
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32], // Teredo
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4: it carries an IPv4 inside
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  NOT_PUBLIC_V6.addSubnet(net, prefix, 'ipv6')

/** Whether an address is on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 0) return false
  return family === 4
    ? !NOT_PUBLIC_V4.check(address, 'ipv4')
    : !NOT_PUBLIC_V6.check(address, 'ipv6')
}

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

export interface UrlDownloaderOptions {
  /** The name's addresses; the system resolver by default. */
  resolve?: (host: string) => Promise<ResolvedAddress[]>
  /** Which addresses may be reached; `isPublicAddress` by default. */
  isAllowedAddress?: (address: string) => boolean
  /** Tests only: plain http, on any port, so a local server can play the internet. */
  allowPlainHttpForTests?: boolean
}

async function systemResolve(host: string): Promise<ResolvedAddress[]> {
  const found = await dnsLookup(host, { all: true, order: 'verbatim' })
  return found.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }))
}

/** The `filename` of `Content-Disposition`, or the last part of the path if it has a dot. */
export function fileNameOf(disposition: string | undefined, url: URL): string | null {
  if (disposition) {
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)
    if (star?.[1])
      try {
        return decodeURIComponent(star[1].trim())
      } catch {
        // a broken encoding: the plain filename, or the path
      }
    const plain = /filename\s*=\s*"([^"]*)"|filename\s*=\s*([^;]+)/.exec(disposition)
    const name = (plain?.[1] ?? plain?.[2])?.trim()
    if (name) return name
  }
  const last = url.pathname.split('/').at(-1) ?? ''
  try {
    const decoded = decodeURIComponent(last)
    return decoded.includes('.') ? decoded : null
  } catch {
    return null
  }
}

function checkUrl(raw: string | URL, plainHttp: boolean): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new DownloadError('URL_NOT_ALLOWED', 'not an address')
  }
  const protocolOk = url.protocol === 'https:' || (plainHttp && url.protocol === 'http:')
  if (!protocolOk) throw new DownloadError('URL_NOT_ALLOWED', `protocol ${url.protocol}`)
  if (url.username !== '' || url.password !== '')
    throw new DownloadError('URL_NOT_ALLOWED', 'credentials in the address')
  if (url.port !== '' && !plainHttp) throw new DownloadError('URL_NOT_ALLOWED', 'a port')
  if (url.hostname === '') throw new DownloadError('URL_NOT_ALLOWED', 'no host')
  return url
}

/** A host with only the address given: Node's connection asks this instead of the DNS. */
function fixedLookup(chosen: ResolvedAddress): LookupFunction {
  return (_host, options, callback) => {
    if ((options as { all?: boolean }).all)
      (callback as unknown as (e: null, a: ResolvedAddress[]) => void)(null, [chosen])
    else callback(null, chosen.address, chosen.family)
  }
}

/** The promise, or an abort of the signal first (a name server that never answers). */
function withSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('aborted'))
  return new Promise<T>((resolvePromise, reject) => {
    const onAbort = () => {
      reject(new Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolvePromise(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

export function createUrlDownloader(options: UrlDownloaderOptions = {}): UrlDownloader {
  const resolve = options.resolve ?? systemResolve
  const allowed = options.isAllowedAddress ?? isPublicAddress
  const plainHttp = options.allowPlainHttpForTests === true

  async function addressOf(url: URL, signal: AbortSignal): Promise<ResolvedAddress> {
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const literal = isIP(host)
    const addresses =
      literal === 0
        ? await withSignal(resolve(host), signal).catch((error: unknown) => {
            if (signal.aborted) throw error
            throw new DownloadError('DOWNLOAD_FAILED', 'name not resolved')
          })
        : [{ address: host, family: literal as 4 | 6 }]
    const first = addresses[0]
    if (!first) throw new DownloadError('DOWNLOAD_FAILED', 'name not resolved')
    // every address, not just the one used: a name with a private one is not trusted
    if (addresses.some((a) => !allowed(a.address))) throw new DownloadError('ADDRESS_NOT_ALLOWED')
    return first
  }

  function get(url: URL, address: ResolvedAddress, signal: AbortSignal) {
    const send = url.protocol === 'http:' ? httpRequest : httpsRequest
    return new Promise<IncomingMessage>((resolveResponse, reject) => {
      const req = send(
        {
          protocol: url.protocol,
          hostname: url.hostname.replace(/^\[|\]$/g, ''),
          ...(url.port === '' ? {} : { port: Number(url.port) }),
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          lookup: fixedLookup(address),
          // no pooled socket of another request, no proxy, no cookie
          agent: false,
          signal,
          headers: {
            'user-agent': 'Feedway',
            accept: '*/*',
            'accept-encoding': 'identity',
          },
        },
        resolveResponse,
      )
      req.once('error', reject)
      req.end()
    })
  }

  return {
    async open(raw, { maxBytes, timeoutMs }): Promise<DownloadedFile> {
      const controller = new AbortController()
      const timer = setTimeout(() => {
        controller.abort()
      }, timeoutMs)
      const failed = (error: unknown): never => {
        if (error instanceof DownloadError) throw error
        if (controller.signal.aborted) throw new DownloadError('DOWNLOAD_TIMEOUT')
        throw new DownloadError('DOWNLOAD_FAILED', (error as { code?: string }).code)
      }
      let url = checkUrl(raw, plainHttp)
      let res: IncomingMessage | null = null
      try {
        for (let hop = 0; ; hop += 1) {
          const address = await addressOf(url, controller.signal)
          const answer = await get(url, address, controller.signal)
          const remote = answer.socket.remoteAddress
          if (remote !== undefined && !allowed(remote)) {
            answer.destroy()
            throw new DownloadError('ADDRESS_NOT_ALLOWED')
          }
          const status = answer.statusCode ?? 0
          if (REDIRECTS.has(status)) {
            const location = answer.headers.location
            // its body is not needed: kept open, a slow one would outlive the timer
            answer.destroy()
            if (!location) throw new DownloadError('DOWNLOAD_FAILED', `status ${String(status)}`)
            if (hop >= MAX_REDIRECTS) throw new DownloadError('TOO_MANY_REDIRECTS')
            url = checkUrl(new URL(location, url), plainHttp)
            continue
          }
          if (status !== 200) {
            answer.destroy()
            throw new DownloadError('DOWNLOAD_FAILED', `status ${String(status)}`)
          }
          res = answer
          break
        }
      } catch (error) {
        clearTimeout(timer)
        return failed(error)
      }
      const response = res
      const declared = Number(response.headers['content-length'])
      const contentLength = Number.isSafeInteger(declared) && declared >= 0 ? declared : null
      if (contentLength !== null && contentLength > maxBytes) {
        clearTimeout(timer)
        response.destroy()
        throw new DownloadError('FILE_TOO_LARGE')
      }
      const close = () => {
        clearTimeout(timer)
        response.destroy()
      }
      async function* body(): AsyncGenerator<Uint8Array> {
        let read = 0
        try {
          for await (const chunk of response as AsyncIterable<Buffer>) {
            read += chunk.byteLength
            if (read > maxBytes) throw new DownloadError('FILE_TOO_LARGE')
            yield chunk
          }
        } catch (error) {
          failed(error)
        } finally {
          close()
        }
      }
      return {
        body: body(),
        close,
        contentLength,
        fileName: fileNameOf(response.headers['content-disposition'], url),
        host: url.hostname,
      }
    },
  }
}
