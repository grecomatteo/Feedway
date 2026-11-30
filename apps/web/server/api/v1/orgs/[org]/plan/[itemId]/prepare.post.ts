import { preparePlanItem } from '@app/application'
import { preparePlanItemRoute } from '@app/contracts'

export default defineApiRoute(
  preparePlanItemRoute,
  ({ actor, params, request }) =>
    preparePlanItem(useDeps(), actor, { itemId: params.itemId }, request),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
