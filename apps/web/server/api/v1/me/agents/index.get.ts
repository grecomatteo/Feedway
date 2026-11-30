import { listMyAgentConnections } from '@app/application'
import { myAgentsRoute } from '@app/contracts'

export default defineApiRoute(myAgentsRoute, async ({ session }) => {
  const deps = agentsDeps()
  return {
    mcpUrl: deps.authorization.resource,
    items: await listMyAgentConnections(deps, session.user),
  }
})
