import { revokeAgentConnection } from '@app/application'
import { revokeAgencyAgentRoute } from '@app/contracts'

export default defineApiRoute(revokeAgencyAgentRoute, async ({ actor, params, ip }) => {
  await revokeAgentConnection(agentsDeps(), actor, params.agentId, { ip })
  return { ok: true as const }
})
