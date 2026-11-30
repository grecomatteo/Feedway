import { updateAgentSettings } from '@app/application'
import { updateAgentSettingsRoute } from '@app/contracts'

export default defineApiRoute(updateAgentSettingsRoute, ({ actor, session, body, ip }) =>
  updateAgentSettings(agentsDeps(), actor, session.session, body, { ip }),
)
