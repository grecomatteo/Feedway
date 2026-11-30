import { revokeMyAgentConnection } from '@app/application'
import { revokeMyAgentRoute } from '@app/contracts'

export default defineApiRoute(revokeMyAgentRoute, async ({ session, params, ip }) => {
  await revokeMyAgentConnection(agentsDeps(), session.user, params.agentId, { ip })
  return { ok: true as const }
})
