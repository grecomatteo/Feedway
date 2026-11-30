import { CLIENT_POST_STATUSES, instantToZoned, type Platform, type PostType } from '@app/domain'
import type { PublishingPostStatus } from '@app/domain'
import { getAccountPlatforms } from '../accounts/index.js'
import { getMediaForPosts } from '../media/index.js'
import type { Tx } from '../ports/tx.js'
import { shownTargets } from './agenda.js'

// The posts of a client for its link (plan 10 Task 5, «Moduli»): read without a person, since
// a link has none, only from «scheduled» on and never from «Eliminati». The fields are the ones
// the client's view may use, copied one by one; the view decides which of them it shows.

/** More than a client publishes in a month and a half: the rest is left out. */
export const CLIENT_POSTS_MAX = 500

const OUT = new Set(['published', 'verifying', 'confirmed'])

export interface ClientPostFile {
  mediaId: string
  kind: 'image' | 'video'
  /** the `thumbnail` copy (JPEG) is ready */
  thumbnail: boolean
  /** the `preview` copy (MP4 720p) is ready: a video can be watched */
  preview: boolean
}

export interface ClientPostRecord {
  id: string
  type: PostType
  status: PublishingPostStatus
  scheduledAt: Date
  /** the day and time in the agency's zone */
  localDate: string
  localTime: string
  /** the common text */
  caption: string
  platforms: Platform[]
  /** in the post's order, files deleted from the library left out */
  files: ClientPostFile[]
  /** the links of the destinations already out */
  permalinks: { platform: Platform; url: string }[]
}

/**
 * The client's posts from `from` (included) to `to` (excluded), by time: from «scheduled» on,
 * not in «Eliminati». Inside the caller's transaction, scoped to the agency.
 */
export async function listClientPosts(
  tx: Tx,
  input: { organizationId: string; workspaceId: string; from: Date; to: Date; timeZone: string },
): Promise<ClientPostRecord[]> {
  const { organizationId, workspaceId } = input
  const records = await tx.posts.listForCalendar(organizationId, [workspaceId], {
    period: { from: input.from, to: input.to },
    statuses: CLIENT_POST_STATUSES,
    types: [],
    authorIds: [],
    accountIds: [],
    labelIds: [],
    limit: CLIENT_POSTS_MAX,
  })
  if (records.length === 0) return []
  const platforms = await getAccountPlatforms(tx, organizationId, [workspaceId])
  const media = await getMediaForPosts(
    tx,
    { organizationId, workspaceId },
    records.flatMap((p) => p.mediaIds),
  )
  const targets = await tx.publishing.targetsOfPosts(
    organizationId,
    records.map((p) => p.id),
  )
  return records.flatMap((p) => {
    if (p.scheduledAt === null) return []
    const local = instantToZoned(p.scheduledAt, input.timeZone)
    const files = p.mediaIds.flatMap((id): ClientPostFile[] => {
      const file = media.get(id)
      if (!file || file.status === 'deleted') return []
      return [
        {
          mediaId: id,
          kind: file.kind,
          thumbnail: file.variants.includes('thumbnail'),
          preview: file.variants.includes('preview'),
        },
      ]
    })
    return [
      {
        id: p.id,
        type: p.type,
        status: p.status,
        scheduledAt: p.scheduledAt,
        localDate: local.localDate,
        localTime: local.localTime,
        caption: p.caption,
        platforms: [
          ...new Set(
            shownTargets(p.targets).flatMap((t) => {
              const platform = platforms.get(t.accountId)
              return platform ? [platform] : []
            }),
          ),
        ],
        files,
        permalinks: targets
          .filter((t) => t.postId === p.id && OUT.has(t.status) && t.permalink !== null)
          .flatMap((t) => {
            const platform = platforms.get(t.accountId)
            return platform && t.permalink ? [{ platform, url: t.permalink }] : []
          }),
      },
    ]
  })
}
