import { getClientPrint } from '@app/application'
import { renderClientPrint } from '../../../../public-host/share/render.js'

// The client's calendar to print (spec §11.10, plan 10 Task 7): the view of a link with the
// options asked (`anteprime`, `pubblicati`, `preparazione`, each on unless `0`; never the
// text, the paper has time and type only), for who manages the client's links.
export default defineEventHandler(async (event) => {
  const actor = await readPrint(() => requireOrgActor(event))
  const org = getRouterParam(event, 'org', { decode: true }) ?? ''
  const slug = getRouterParam(event, 'slug', { decode: true }) ?? ''
  const query = getQuery(event)
  const print = await readPrint(() =>
    getClientPrint(useDeps(), actor, {
      workspaceSlug: slug,
      options: {
        caption: false,
        previews: printOption(query['anteprime']),
        published: printOption(query['pubblicati']),
        plan: printOption(query['preparazione']),
      },
    }),
  )
  return sendPrintPage(event, renderClientPrint(print.view, panelPrintSources(org, print)))
})
