import { listMyApiTokens } from '@app/application'
import { myApiTokensRoute } from '@app/contracts'

export default defineApiRoute(myApiTokensRoute, ({ session }) =>
  listMyApiTokens(apiTokensDeps(), session.user),
)
