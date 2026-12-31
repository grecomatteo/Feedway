import { Resolver } from 'node:dns/promises'
import { request } from 'node:https'
import type { MediaHostProbe } from '@app/application'
import { isPublicAddress } from '../mail/smtp/destination.js'

/**
 * Public resolvers, never the machine's: on the tailnet the name of a Funnel node may lead to its
 * private address, while Meta sees Tailscale's public ones.
 */
const PUBLIC_RESOLVERS = ['1.1.1.1', '8.8.8.8']
/** Meta gives up on a file after about 9 seconds (Instagram, test of 29/12/2026). */
const ANSWER_MS = 8_000
/** Tailscale gives 3 or so: a forged answer opens no crowd of connections. */
const MAX_ADDRESSES = 16
/** The name answers, and has no address. */
const NO_ADDRESS = new Set(['ENODATA', 'ENOTFOUND'])

async function publicAddresses(name: string): Promise<string[] | null> {
  const resolver = new Resolver({ timeout: 3_000, tries: 2 })
  resolver.setServers(PUBLIC_RESOLVERS)
  try {
    // a forged answer never leads into our own networks
    return (await resolver.resolve4(name)).filter(isPublicAddress).slice(0, MAX_ADDRESSES)
  } catch (error) {
    return NO_ADDRESS.has((error as { code?: string }).code ?? '') ? [] : null
  }
}

/** `robots.txt` from one address, with the host's name in the TLS and in the request. */
function answers(url: URL, address: string, ca?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(
      {
        host: address,
        port: url.port || 443,
        servername: url.hostname,
        path: '/robots.txt',
        headers: { host: url.host },
        // a connection of its own: a kept one would hide an address that takes no new ones
        agent: false,
        signal: AbortSignal.timeout(ANSWER_MS),
        ...(ca === undefined ? {} : { ca }),
      },
      (res) => {
        resolve(res.statusCode === 200)
        res.destroy()
      },
    )
    req.on('error', () => {
      resolve(false)
    })
    // an answer that is neither (a 101) only closes: without this the round never ends
    req.on('close', () => {
      resolve(false)
    })
    req.end()
  })
}

export function createMediaHostProbe(
  url: URL,
  /** the tests' own: the addresses of the name, and the authority of its certificate */
  opts: { addresses?: () => Promise<string[] | null>; ca?: string } = {},
): MediaHostProbe {
  return {
    async measure() {
      const found = await (opts.addresses ?? (() => publicAddresses(url.hostname)))()
      if (found === null) return null
      return Promise.all(
        found.map(async (address) => ({ address, ok: await answers(url, address, opts.ca) })),
      )
    },
  }
}

/** For Funnel only: it alone has several addresses, and a name of its own. null: another host. */
export function createFunnelProbe(url: URL | null): MediaHostProbe | null {
  return url?.protocol === 'https:' && url.hostname.endsWith('.ts.net')
    ? createMediaHostProbe(url)
    : null
}
