import { requestBackup } from '@app/application'
import { requestBackupRoute } from '@app/contracts'

export default defineApiRoute(
  requestBackupRoute,
  async ({ actor, ip }) => {
    const { requestedAt } = await requestBackup(useDeps(), actor, { ip })
    return { requestedAt: requestedAt.toISOString() }
  },
  // a stolen session must not keep the backup running all day (security review, Task 5)
  { rateLimit: PLATFORM_SETTINGS_RATE_LIMIT },
)
