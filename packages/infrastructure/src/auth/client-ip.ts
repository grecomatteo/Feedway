import { isIP } from 'node:net'

/**
 * The address of the person on the other side. The proxy in front of the panel (Tailscale serve)
 * appends or sets the address it saw as the last `X-Forwarded-For` entry, so only that entry is
 * trustworthy: anything before it was written by the client. Without the header (no proxy,
 * tests) the connection address counts.
 *
 * `cloudflare`: the request came in on a port only the Cloudflare tunnel reaches (ADR 029).
 * There Cloudflare's edge sets `CF-Connecting-IP` and replaces whatever the client sent, while
 * `X-Forwarded-For` keeps the client's own entries; without a valid one, the tunnel's address
 * counts, so a broken header never escapes the limits.
 */
export function clientIp(
  headers: Headers,
  remoteAddress: string | undefined,
  source: 'forwarded' | 'cloudflare' = 'forwarded',
): string | null {
  if (source === 'cloudflare') {
    const edge = plainAddress(headers.get('cf-connecting-ip')?.trim())
    return edge ?? plainAddress(remoteAddress)
  }
  const forwarded = headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return plainAddress(forwarded?.at(-1) ?? remoteAddress)
}

function plainAddress(address: string | undefined): string | null {
  if (address === undefined || address === '') return null
  const plain = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  // anything else would break the inet column of the activity log (and is not an address)
  return isIP(plain) === 0 ? null : plain
}
