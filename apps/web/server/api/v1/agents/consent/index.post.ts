import { answerConsent } from '@app/application'
import { answerAgentConsentRoute } from '@app/contracts'

// The panel's cookies go to the authorization server, which reads the same session
export default defineApiRoute(answerAgentConsentRoute, ({ event, session, body, ip }) =>
  answerConsent(
    agentsDeps(),
    session.session,
    {
      oauthQuery: body.oauthQuery,
      headers: event.headers,
      accept: body.accept,
      organizationId: body.organizationId,
      scopes: body.scopes,
    },
    { ip },
  ),
)
