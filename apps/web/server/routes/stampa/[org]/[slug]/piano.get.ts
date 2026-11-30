import { getPlanPrint } from '@app/application'
import { isLocalMonth } from '@app/domain'
import { renderPlanPrint } from '../../../../public-host/share/render.js'

// The editorial plan to print (spec §11.12, plan 10 Task 7, Scelta 10): from the month shown in
// the panel (`da=2026-12`, the agency's current month without it), for who sees the plan.
export default defineEventHandler(async (event) => {
  const actor = await readPrint(() => requireOrgActor(event))
  const org = getRouterParam(event, 'org', { decode: true }) ?? ''
  const slug = getRouterParam(event, 'slug', { decode: true }) ?? ''
  const asked = getQuery(event)['da']
  if (asked !== undefined && !isLocalMonth(asked)) throw createError({ statusCode: 404 })
  const print = await readPrint(() =>
    getPlanPrint(useDeps(), actor, { workspaceSlug: slug, from: asked }),
  )
  return sendPrintPage(event, renderPlanPrint(print.view, panelPrintSources(org, print)))
})
