import {
  clientPostState,
  clientViewMonths,
  dayBounds,
  clientViewToday,
  isModuleEnabled,
  storedTimeZone,
  type ClientPostState,
  type Platform,
  type PlanItemType,
  type PostType,
  type ClientViewMonthRange,
  type ShareLinkOptions,
} from '@app/domain'
import { getClientLogoKey } from '../accounts/index.js'
import { readLinkInsights, type LinkInsights, type LinkInsightsPeriod } from '../insights/index.js'
import { getBranding } from '../organizations/index.js'
import { clientPlanEntries, type ClientPlanEntry } from '../plan/index.js'
import type { Clock } from '../ports/clock.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { listClientPosts, type ClientPostRecord } from '../posts/index.js'
import { activeShareLink } from './active.js'
import type { ResolvedShareLink } from './resolve.js'

// What the client sees through its link (spec §11.10, plan 10 Task 5): closed types built field
// by field, never by spreading a record of the panel, so a field added there never reaches the
// client. No note, author, label, internal state or error ever gets in.

/** One file of a post: its thumbnail (JPEG), and for a video the copy to watch (MP4). */
export interface ClientViewFile {
  mediaId: string
  kind: 'image' | 'video'
  /** a video with its `preview` copy ready: it can be watched */
  playable: boolean
}

export interface ClientViewPost {
  id: string
  /** the day and time in the agency's zone */
  localDate: string
  localTime: string
  type: PostType
  platforms: Platform[]
  /** the accounts it goes out on: «@nome» on Instagram, the page's name on Facebook */
  accounts: { platform: Platform; name: string }[]
  state: ClientPostState
  /** null: the link does not show the text */
  caption: string | null
  /** the files with a thumbnail; empty when the link does not show the previews */
  files: ClientViewFile[]
  /**
   * The photo chosen as a reel's cover, with its thumbnail (its `mediaId`): the picture of the
   * post in the calendar and the print; null without one or when the link hides the previews.
   */
  cover: string | null
  /** the links of the destinations already out; empty unless the link shows the published */
  links: { platform: Platform; url: string }[]
}

/** A content of the plan not yet scheduled: always «In preparazione», never «In ritardo». */
export interface ClientViewPlanItem {
  id: string
  localDate: string
  /** null: the whole day */
  localTime: string | null
  type: PlanItemType
  title: string
}

export interface ClientViewMonth {
  /** `YYYY-MM` */
  month: string
  /** the days shown, both included */
  from: string
  to: string
  posts: ClientViewPost[]
  plan: ClientViewPlanItem[]
}

export interface ClientView {
  clientName: string
  agencyName: string
  /** which logos the page can ask for; without one it shows the name */
  logos: { agency: boolean; client: boolean }
  /** the agency's colour and the text on it (plan 10 P7); Feedway's orange by default */
  brand: { background: string; text: string }
  timeZone: string
  /** the agency's day at the read */
  today: string
  months: ClientViewMonth[]
  /** the statistics the agency chose for the link (plan 12b); null: switched off */
  insights: LinkInsights | null
}

/** A post of the client as the link shows it, with the options of the link; null: not shown. */
export function toClientViewPost(
  post: ClientPostRecord,
  options: ShareLinkOptions,
  now: Date,
): ClientViewPost | null {
  const state = clientPostState(post.status, post.scheduledAt, now)
  if (state === null || (state === 'published' && !options.published)) return null
  return {
    id: post.id,
    localDate: post.localDate,
    localTime: post.localTime,
    type: post.type,
    platforms: [...post.platforms],
    accounts: post.accounts.map((a) => ({ ...a })),
    state,
    caption: options.caption ? post.caption : null,
    files: options.previews
      ? post.files
          .filter((f) => f.thumbnail)
          .map((f) => ({
            mediaId: f.mediaId,
            kind: f.kind,
            playable: f.kind === 'video' && f.preview,
          }))
      : [],
    cover: options.previews && post.cover?.thumbnail ? post.cover.mediaId : null,
    links: options.published
      ? post.permalinks.map((l) => ({ platform: l.platform, url: l.url }))
      : [],
  }
}

export function toClientViewPlanItem(entry: ClientPlanEntry): ClientViewPlanItem {
  return {
    id: entry.id,
    localDate: entry.localDate,
    localTime: entry.localTime,
    type: entry.type,
    title: entry.title,
  }
}

/**
 * The view of an active link, read in the agency's scope without a person; null when the link
 * is not active (any more): the page answers «non più attivo», the same for every case.
 */
export async function getClientView(
  deps: { uow: UnitOfWork; clock: Clock },
  link: ResolvedShareLink,
  /** the period of the statistics, when the agency shows them */
  insightsPeriod: LinkInsightsPeriod = 'last_28',
): Promise<ClientView | null> {
  if (link.state !== 'active') return null
  const { organizationId, workspaceId } = link
  const scope = { organizationId, workspaceId }
  return deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const now = deps.clock.now()
    const active = await activeShareLink(tx, link, now)
    if (!active) return null
    const { record, organization, workspace } = active
    const timeZone = storedTimeZone(organization.settings)
    const today = clientViewToday(now, timeZone)
    const withPlan = record.options.plan && isModuleEnabled(organization.settings, 'plan')
    const months = await readClientMonths(tx, {
      ...scope,
      timeZone,
      options: record.options,
      today,
      now,
      withPlan,
    })
    const branding = await getBranding(tx, organizationId)
    return {
      clientName: workspace.name,
      agencyName: organization.name,
      brand: { background: branding.color.background, text: branding.color.text },
      logos: {
        agency: branding.logoKey !== null,
        client: (await getClientLogoKey(tx, scope)) !== null,
      },
      timeZone,
      today,
      months,
      insights: await readLinkInsights(
        tx,
        {
          organizationId,
          workspaceId,
          workspaceName: workspace.name,
          organizationSettings: organization.settings,
          timeZone,
          today,
        },
        now,
        insightsPeriod,
      ),
    }
  })
}

/**
 * The months of Scelta 5 (or those asked by a print), one read each (at most 31 days, under the
 * 42 of a read): the first one always, the later ones up to the last that has something to show.
 */
export async function readClientMonths(
  tx: Tx,
  input: {
    organizationId: string
    workspaceId: string
    timeZone: string
    options: ShareLinkOptions
    today: string
    now: Date
    withPlan: boolean
    /** the months to read; by default those of the link (Scelta 5) */
    ranges?: ClientViewMonthRange[]
    /** the contents of the plan to show; by default those not yet scheduled (§11.10) */
    planEntries?: typeof clientPlanEntries
    /** whether the posts are read: not for the print of the plan */
    withPosts?: boolean
  },
): Promise<ClientViewMonth[]> {
  const { organizationId, workspaceId, timeZone, options } = input
  const months: ClientViewMonth[] = []
  for (const range of input.ranges ?? clientViewMonths(input.today, options.nextDays)) {
    const { start, end } = dayBounds(range.from, range.to, timeZone)
    const posts =
      input.withPosts === false
        ? []
        : (
            await listClientPosts(tx, {
              organizationId,
              workspaceId,
              from: start,
              to: end,
              timeZone,
            })
          ).flatMap((p) => toClientViewPost(p, options, input.now) ?? [])
    const plan = input.withPlan
      ? (
          await (input.planEntries ?? clientPlanEntries)(tx, {
            organizationId,
            workspaceId,
            from: range.from,
            to: range.to,
          })
        ).map(toClientViewPlanItem)
      : []
    months.push({ month: range.month, from: range.from, to: range.to, posts, plan })
  }
  // the later months only up to the last one with something in it
  let last = 0
  months.forEach((m, i) => {
    if (m.posts.length > 0 || m.plan.length > 0) last = i
  })
  return months.slice(0, last + 1)
}
