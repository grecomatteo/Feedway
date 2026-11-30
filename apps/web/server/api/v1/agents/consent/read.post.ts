import { readConsentRequest } from '@app/application'
import { readAgentConsentRoute } from '@app/contracts'

export default defineApiRoute(readAgentConsentRoute, ({ session, body }) =>
  readConsentRequest(agentsDeps(), session.session, { oauthQuery: body.oauthQuery }),
)
