import { MODULES, getCalendar } from '@app/application'
import { calendarRoute } from '@app/contracts'

export default defineApiRoute(calendarRoute, async ({ actor, query, event }) => {
  const { from, to, workspaceId, ...filters } = query
  const calendar = await getCalendar({ ...useDeps(), modules: MODULES }, actor, {
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(workspaceId === undefined ? {} : { workspaceId }),
    filters: calendarFiltersOf(filters),
  })
  setServerTiming(event)
  return calendar
})
