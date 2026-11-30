export type { AgentsDeps } from './agents-deps.js'
export {
  answerConsent,
  consentSessionIsFresh,
  readConsentRequest,
  type ConsentAgencyDto,
  type ConsentRequestDto,
} from './consent.js'
export {
  listAgentConnections,
  listMyAgentConnections,
  revokeAgentConnection,
  revokeMyAgentConnection,
  type AgentConnectionDto,
  type MyAgentConnectionDto,
} from './connections.js'
export { endAgentConnections, endAgentConnectionsOfPerson } from './end-connections.js'
export { agentsModule } from './module.js'
export { getAgentSettings, updateAgentSettings } from './settings.js'
