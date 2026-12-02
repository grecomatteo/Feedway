import { getPlatformStatus } from '@app/application'
import { platformStatusRoute } from '@app/contracts'

export default defineApiRoute(platformStatusRoute, async ({ actor, ip }) =>
  platformStatusDto(await getPlatformStatus(platformStatusDeps(useDeps()), actor, { ip })),
)
