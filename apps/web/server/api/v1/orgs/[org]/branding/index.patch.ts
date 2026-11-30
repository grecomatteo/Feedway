import { readBranding, updateBranding } from '@app/application'
import { updateBrandingRoute } from '@app/contracts'

export default defineApiRoute(updateBrandingRoute, async ({ actor, session, body, ip }) => {
  const deps = useDeps()
  await updateBranding(deps, actor, session.session, body, { ip })
  return brandingDto(await readBranding(deps, actor))
})
