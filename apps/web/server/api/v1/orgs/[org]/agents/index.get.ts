import { can } from '@app/domain'
import { getAgentSettings, listAgentConnections } from '@app/application'
import { agencyAgentsRoute } from '@app/contracts'

export default defineApiRoute(agencyAgentsRoute, async ({ actor }) => {
  const deps = agentsDeps()
  const { organizationId } = actor
  const seesSettings = can(actor, 'organization.settings.view', { organizationId })
  return {
    mcpUrl: deps.authorization.resource,
    settings: seesSettings ? await getAgentSettings(deps, actor) : null,
    canManageSettings: can(actor, 'organization.settings.manage', { organizationId }),
    seesEveryone: can(actor, 'users.manage', { organizationId }),
    items: await listAgentConnections(deps, actor),
  }
})
