import { requestBackup } from '@app/application'
import { requestBackupRoute } from '@app/contracts'

export default defineApiRoute(requestBackupRoute, async ({ actor, ip }) => {
  const { requestedAt } = await requestBackup(useDeps(), actor, { ip })
  return { requestedAt: requestedAt.toISOString() }
})
