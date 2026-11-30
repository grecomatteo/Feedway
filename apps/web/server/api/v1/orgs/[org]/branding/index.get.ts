import { readBranding } from '@app/application'
import { brandingRoute } from '@app/contracts'

export default defineApiRoute(brandingRoute, async ({ actor }) =>
  brandingDto(await readBranding(useDeps(), actor)),
)
