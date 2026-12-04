import { clientIp } from '@app/infrastructure'

/**
 * Better Auth and the rate limits read the client address only from this header: the last
 * `X-Forwarded-For` entry Tailscale wrote, or `CF-Connecting-IP` on the tunnel's port (ADR 029).
 */
export default defineEventHandler((event) => {
  const source = fromPanelTunnel(event) ? 'cloudflare' : 'forwarded'
  const ip = clientIp(event.headers, event.node.req.socket.remoteAddress, source)
  overrideRequestHeader(event, 'x-app-client-ip', ip)
})
