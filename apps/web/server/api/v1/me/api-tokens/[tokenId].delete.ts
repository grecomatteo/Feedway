import { revokeMyApiToken } from '@app/application'
import { revokeApiTokenRoute } from '@app/contracts'

export default defineApiRoute(revokeApiTokenRoute, async ({ session, params, ip }) => {
  await revokeMyApiToken(apiTokensDeps(), session.user, params.tokenId, { ip })
  return { ok: true as const }
})
