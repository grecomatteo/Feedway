import { createApiToken } from '@app/application'
import { createApiTokenRoute } from '@app/contracts'

export default defineApiRoute(
  createApiTokenRoute,
  ({ session, body, ip }) =>
    createApiToken(apiTokensDeps(), session.user, session.session, body, { ip }),
  { rateLimit: API_TOKENS_RATE_LIMIT },
)
