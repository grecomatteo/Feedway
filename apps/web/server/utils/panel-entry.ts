import type { H3Event } from 'h3'

/**
 * Whether the request came in on the panel's tunnel port (ADR 029): the port the connection
 * reached, which only cloudflared can, never a header a client could write.
 */
export function fromPanelTunnel(event: H3Event): boolean {
  const { tunnel, panelTunnelPort } = useDeps().config
  return tunnel && event.node.req.socket.localPort === panelTunnelPort
}

/**
 * The panel's own origin for this request: PANEL_URL from the tunnel, the service door's on
 * the tailnet when the panel has one (PANEL_SERVICE_URL), else PANEL_URL.
 */
export function panelOriginOf(event: H3Event): string {
  const { panelUrl, panelServiceUrl } = useDeps().config
  if (fromPanelTunnel(event) || panelServiceUrl === null) return panelUrl.origin
  return panelServiceUrl.origin
}
