import {
  clientPostState,
  clientViewMonths,
  dayBounds,
  instantToZoned,
  isModuleEnabled,
  shareLinkState,
  storedTimeZone,
  type ClientPostState,
  type Platform,
  type PlanItemType,
  type PostType,
  type ShareLinkOptions,
} from '@app/domain'
import { getClientLogoKey } from '../accounts/index.js'
import { clientPlanEntries, type ClientPlanEntry } from '../plan/index.js'
import type { Clock } from '../ports/clock.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { listClientPosts, type ClientPostRecord } from '../posts/index.js'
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
  state: ClientPostState
  /** null: the link does not show the text */
  caption: string | null
  /** the files with a thumbnail; empty when the link does not show the previews */
  files: ClientViewFile[]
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
  timeZone: string
  /** the agency's day at the read */
  today: string
  months: ClientViewMonth[]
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
): Promise<ClientView | null> {
  if (link.state !== 'active') return null
  const { organizationId, workspaceId } = link
  const scope = { organizationId, workspaceId }
  return deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const now = deps.clock.now()
    const record = await tx.shareLinks.find(scope, link.linkId)
    const organization = await tx.organizations.findById(organizationId)
    const workspace = await tx.workspaces.findById(organizationId, workspaceId)
    // revoked, expired, archived or suspended since the token was resolved
    if (
      !record ||
      shareLinkState(record, now) !== 'active' ||
      organization?.status !== 'active' ||
      !workspace ||
      workspace.archivedAt !== null
    )
      return null
    const timeZone = storedTimeZone(organization.settings)
    const today = instantToZoned(now, timeZone).localDate
    const withPlan = record.options.plan && isModuleEnabled(organization.settings, 'plan')
    const months = await readMonths(tx, {
      ...scope,
      timeZone,
      options: record.options,
      today,
      now,
      withPlan,
    })
    return {
      clientName: workspace.name,
      agencyName: organization.name,
      logos: {
        agency: (await tx.branding.logoKey(organizationId)) !== null,
        client: (await getClientLogoKey(tx, scope)) !== null,
      },
      timeZone,
      today,
      months,
    }
  })
}

/**
 * The months of Scelta 5, one read each (at most 31 days, under the 42 of a read): the current
 * one always, the later ones up to the last that has something to show.
 */
async function readMonths(
  tx: Tx,
  input: {
    organizationId: string
    workspaceId: string
    timeZone: string
    options: ShareLinkOptions
    today: string
    now: Date
    withPlan: boolean
  },
): Promise<ClientViewMonth[]> {
  const { organizationId, workspaceId, timeZone, options } = input
  const months: ClientViewMonth[] = []
  for (const range of clientViewMonths(input.today, options.nextDays)) {
    const { start, end } = dayBounds(range.from, range.to, timeZone)
    const posts = (
      await listClientPosts(tx, { organizationId, workspaceId, from: start, to: end, timeZone })
    ).flatMap((p) => toClientViewPost(p, options, input.now) ?? [])
    const plan = input.withPlan
      ? (
          await clientPlanEntries(tx, {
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
