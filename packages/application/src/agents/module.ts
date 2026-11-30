import type { ModuleDefinition, UserAnonymizedHandler } from '../module-definition.js'
import { getContextTool } from './context-tool.js'
import { endAgentConnectionsOfPerson } from './end-connections.js'

/** A person removed from the platform keeps no agent: their connections end with the account. */
const endAgentsOfAnonymized: UserAnonymizedHandler = async ({ userId, at }, { uow }) => {
  await endAgentConnectionsOfPerson(uow, {
    userId,
    reason: 'account_deleted',
    actorId: null,
    at,
    origin: { source: 'system', ip: null },
  })
}

/**
 * The agents connected to Feedway (plan 10 Task M2, spec agenti e MCP): consent, connections and
 * the agency's rules. Its permissions are the panel's (`users.manage` to see everyone's,
 * `organization.settings.*` for the rules). Its tool tells the agent who and where it is.
 */
export const agentsModule: ModuleDefinition = {
  name: 'agents',
  permissions: [],
  queues: [],
  mcpTools: [getContextTool],
  onUserAnonymized: endAgentsOfAnonymized,
}
