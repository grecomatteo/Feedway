import type { Server } from 'node:http'
import { publicHostListener, type PublicEntry } from '../public-host/listener'
import { createAddressLimits } from '../public-host/address-limits'

/**
 * The public host's own entries (plan 04 Task 11, ADR 029): with PUBLIC_URL, a listener on
 * PUBLIC_PORT next to the panel's, the one Tailscale Funnel reaches; without it, nothing listens
 * and `/m/*` answers nowhere. With a domain (MEDIA_URL on another name) that port serves only
 * the files for Meta, and a second listener on PUBLIC_TUNNEL_PORT, the one cloudflared reaches,
 * serves the pages.
 */
export default defineNitroPlugin((nitroApp) => {
  const servers: Server[] = []
  depsReady()
    .then(() => {
      const deps = useDeps()
      const { publicUrl, publicPort, publicTunnelPort, tunnel } = deps.config
      if (publicUrl === null) return
      const funnel: PublicEntry = { serves: tunnel ? 'media' : 'all', address: 'forwarded' }
      servers.push(listenEntry(publicHostListener(deps, createAddressLimits(), funnel), publicPort))
      if (tunnel) {
        const pages: PublicEntry = { serves: 'pages', address: 'cloudflare' }
        servers.push(
          listenEntry(publicHostListener(deps, createAddressLimits(), pages), publicTunnelPort),
        )
      }
    })
    .catch(() => {
      // 00.deps already logged it and stops the process
    })
  nitroApp.hooks.hook('close', () => {
    for (const server of servers) server.close()
  })
})
