import type { H3Event } from 'h3'
import type { ClientPrint } from '@app/application'
import { DomainError } from '@app/domain'
import type { PrintSources, SharePage } from '../public-host/share/render.js'

// «Stampa o salva PDF» from the panel (plan 10 Task 7, P5): pages behind the session like the
// others, written by the same module as the client's link, with the pictures from the panel's
// own routes. Anything the person may not print is the same 404 as a client that does not exist.

/** The panel's routes of the pictures a print shows: thumbnails, the logos and the mark. */
export function panelPrintSources(org: string, print: ClientPrint): PrintSources {
  const base = `/api/v1/orgs/${encodeURIComponent(org)}`
  const workspace = `${base}/workspaces/${encodeURIComponent(print.workspaceId)}`
  return {
    mark: '/brand/feedway-horizontal-carbone.svg',
    thumb: (id) => `${workspace}/media/${encodeURIComponent(id)}/file/thumbnail`,
    agencyLogo: print.view.logos.agency ? `${base}/logo/256` : null,
    clientLogo:
      print.clientLogoAccountId === null
        ? null
        : `${base}/accounts/${encodeURIComponent(print.clientLogoAccountId)}/avatar/256`,
  }
}

/** The print, or the panel's 404 for a client not found or not to print. */
export async function readPrint<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (e) {
    if (e instanceof DomainError && (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN'))
      throw createError({ statusCode: 404 })
    throw e
  }
}

/** The page with its own policy: only its styles and its one script, pictures from the panel. */
export function sendPrintPage(event: H3Event, page: SharePage): string {
  setResponseHeader(event, 'content-type', 'text/html; charset=utf-8')
  setResponseHeader(event, 'content-security-policy', page.csp)
  setResponseHeader(event, 'cache-control', 'private, no-store')
  return page.html
}

/** An option of the address: on unless `0`. */
export const printOption = (value: unknown) => value !== '0'
