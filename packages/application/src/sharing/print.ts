import {
  DEFAULT_SHARE_LINK_OPTIONS,
  DomainError,
  can,
  clientViewToday,
  isModuleEnabled,
  planPrintMonths,
  storedTimeZone,
  type LocalMonth,
  type OrgActor,
  type ShareLinkOptions,
} from '@app/domain'
import { getClientLogoAccount } from '../accounts/index.js'
import { getBranding } from '../organizations/index.js'
import { planPrintEntries } from '../plan/index.js'
import type { Clock } from '../ports/clock.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import type { WorkspaceRecord } from '../ports/repositories.js'
import { currentActor } from '../workspaces/index.js'
import { readClientMonths, type ClientView } from './view.js'

// «Stampa o salva PDF» from the panel (spec §11.10, §11.12; plan 10 Task 7, P5): the client's
// view, never the panel's, read with the person's rights. The calendar with the options of a
// link, for who manages the client's links; the editorial plan for who sees it. Anything the
// person may not print is «not found», as a client that does not exist.

/** What the print of the calendar shows: the switches of a link, never «solo i prossimi N». */
export type ClientPrintOptions = Pick<
  ShareLinkOptions,
  'caption' | 'previews' | 'published' | 'plan'
>

export interface ClientPrint {
  view: ClientView
  workspaceId: string
  /** the profile whose picture is the client's logo; null: the print shows the name */
  clientLogoAccountId: string | null
}

const notFound = () => new DomainError('NOT_FOUND', 'Cliente non trovato')

/** The client of the address, seen by the person and not archived, with the person's roles. */
async function printedClient(
  tx: Tx,
  actor: OrgActor,
  slug: string,
): Promise<{ current: OrgActor; workspace: WorkspaceRecord }> {
  const current = await currentActor(tx, actor)
  const workspace = (await tx.workspaces.listVisible(current)).find((w) => w.slug === slug)
  if (!workspace || workspace.archivedAt !== null) throw notFound()
  return { current, workspace }
}

async function printOf(
  tx: Tx,
  input: {
    organizationId: string
    workspace: WorkspaceRecord
    now: Date
    read: (zone: {
      timeZone: string
      today: string
      planOn: boolean
    }) => ReturnType<typeof readClientMonths>
  },
): Promise<ClientPrint> {
  const { organizationId, workspace } = input
  const organization = await tx.organizations.findById(organizationId)
  if (!organization) throw notFound()
  const timeZone = storedTimeZone(organization.settings)
  const today = clientViewToday(input.now, timeZone)
  const planOn = isModuleEnabled(organization.settings, 'plan')
  const months = await input.read({ timeZone, today, planOn })
  const branding = await getBranding(tx, organizationId)
  const logo = await getClientLogoAccount(tx, { organizationId, workspaceId: workspace.id })
  return {
    view: {
      clientName: workspace.name,
      agencyName: organization.name,
      brand: { background: branding.color.background, text: branding.color.text },
      logos: { agency: branding.logoKey !== null, client: logo !== null },
      timeZone,
      today,
      months,
      // the panel's print of the calendar: the statistics have their own report
      insights: null,
    },
    workspaceId: workspace.id,
    clientLogoAccountId: logo?.accountId ?? null,
  }
}

/**
 * The client's calendar as its link would show it with these options: the months of a link
 * (Scelta 5); the print keeps the days from today (§11.10). Who manages the client's links only
 * (`share_link.manage`): for anyone else the client is not found.
 */
export async function getClientPrint(
  deps: { uow: UnitOfWork; clock: Clock },
  actor: OrgActor,
  input: { workspaceSlug: string; options: ClientPrintOptions },
): Promise<ClientPrint> {
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { current, workspace } = await printedClient(tx, actor, input.workspaceSlug)
    const scope = { organizationId, workspaceId: workspace.id }
    if (!can(current, 'share_link.manage', scope)) throw notFound()
    const options: ShareLinkOptions = { ...DEFAULT_SHARE_LINK_OPTIONS, ...input.options }
    const now = deps.clock.now()
    return printOf(tx, {
      organizationId,
      workspace,
      now,
      read: ({ timeZone, today, planOn }) =>
        readClientMonths(tx, {
          ...scope,
          timeZone,
          options: { ...options, nextDays: null },
          today,
          now,
          withPlan: options.plan && planOn,
        }),
    })
  })
}

/**
 * The editorial plan of the client from the month shown (Scelta 10; the current one by default): that month and the next
 * ones with contents, 6 at most, every content with type, title, day and time, never the note.
 * With the module off, or without `plan.view` on the client, the client is not found.
 */
export async function getPlanPrint(
  deps: { uow: UnitOfWork; clock: Clock },
  actor: OrgActor,
  input: { workspaceSlug: string; from?: LocalMonth | undefined },
): Promise<ClientPrint> {
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { current, workspace } = await printedClient(tx, actor, input.workspaceSlug)
    const scope = { organizationId, workspaceId: workspace.id }
    if (!can(current, 'plan.view', scope)) throw notFound()
    const now = deps.clock.now()
    const print = await printOf(tx, {
      organizationId,
      workspace,
      now,
      read: ({ timeZone, today, planOn }) => {
        if (!planOn) throw notFound()
        return readClientMonths(tx, {
          ...scope,
          timeZone,
          options: { ...DEFAULT_SHARE_LINK_OPTIONS, nextDays: null },
          today,
          now,
          withPlan: true,
          withPosts: false,
          ranges: planPrintMonths(input.from ?? today.slice(0, 7)),
          planEntries: planPrintEntries,
        })
      },
    })
    return print
  })
}
