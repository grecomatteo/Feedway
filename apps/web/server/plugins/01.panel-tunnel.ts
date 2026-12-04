import { createServer, type Server } from 'node:http'
import { createAccessCheck } from '../panel-tunnel/access'
import { panelTunnelListener } from '../panel-tunnel/listener'

const EXIT_START_FAILED = 1

/**
 * The panel from the Cloudflare tunnel (ADR 029): with a domain, a listener on
 * PANEL_TUNNEL_PORT, the one cloudflared reaches for `app.<dominio>`, serving the same app as
 * the panel's port after the token of Cloudflare Access. The panel's port stays the service door
 * on the tailnet. The middleware tell the entry by the connection's local port (05.client-ip).
 */
export default defineNitroPlugin((nitroApp) => {
  let server: Server | undefined
  depsReady()
    .then(() => {
      const deps = useDeps()
      const { tunnel, panelAccess, panelTunnelPort } = deps.config
      if (!tunnel) return
      if (panelAccess === null)
        deps.logger.warn(
          {},
          'panel tunnel without Cloudflare Access: PANEL_ACCESS_TEAM and PANEL_ACCESS_AUD are empty',
        )
      const check = panelAccess === null ? null : createAccessCheck(panelAccess)
      // the panel's own timeouts: a piece of an upload takes longer than a public page
      server = createServer(panelTunnelListener(toNodeListener(nitroApp.h3App), check, deps.logger))
      server.once('error', (error: NodeJS.ErrnoException) => {
        console.error('panel tunnel failed to start', error.code ?? error.message)
        process.exit(EXIT_START_FAILED)
      })
      const host = process.env['NITRO_HOST'] ?? process.env['HOST'] ?? undefined
      server.listen(panelTunnelPort, host === '' ? undefined : host, () => {
        deps.logger.info({ port: panelTunnelPort }, 'panel tunnel listening')
      })
    })
    .catch(() => {
      // 00.deps already logged it and stops the process
    })
  nitroApp.hooks.hook('close', () => {
    server?.close()
  })
})
