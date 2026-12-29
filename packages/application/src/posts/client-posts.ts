import { CLIENT_POST_STATUSES, instantToZoned, type Platform, type PostType } from '@app/domain'
import type { PublishingPostStatus } from '@app/domain'
import { getMediaForPosts } from '../media/index.js'
import type { PostRecord } from '../ports/posts.js'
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
  /** the accounts it goes out on, as the client knows them: «@nome» on Instagram, the page's name */
  accounts: { platform: Platform; name: string }[]
  /** in the post's order, files deleted from the library left out */
  files: ClientPostFile[]
  /**
   * A reel's cover chosen among the client's photos (§11.2 point 3), unless deleted; a cover
   * that is a frame of the video has no picture of its own and is left out (null).
   */
  cover: ClientPostFile | null
  /** the links of the destinations already out */
  permalinks: { platform: Platform; url: string }[]
}

/** The photo chosen as a reel's cover; null for another post or a frame of the video. */
const imageCover = (post: PostRecord): string | null =>
  post.type === 'reel' && post.cover?.source === 'image' ? post.cover.mediaId : null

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
  const accounts = new Map(
    (await tx.accounts.list(organizationId, { workspaceIds: [workspaceId] })).map((a) => [
      a.id,
      { platform: a.platform, name: a.username ? `@${a.username}` : a.name },
    ]),
  )
  const platforms = new Map([...accounts].map(([id, a]) => [id, a.platform]))
  const media = await getMediaForPosts(
    tx,
    { organizationId, workspaceId },
    records.flatMap((p) => {
      const cover = imageCover(p)
      return cover === null ? p.mediaIds : [...p.mediaIds, cover]
    }),
  )
  const targets = await tx.publishing.targetsOfPosts(
    organizationId,
    records.map((p) => p.id),
  )
  return records.flatMap((p) => {
    if (p.scheduledAt === null) return []
    const local = instantToZoned(p.scheduledAt, input.timeZone)
    const fileOf = (id: string): ClientPostFile[] => {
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
    }
    const files = p.mediaIds.flatMap(fileOf)
    const coverId = imageCover(p)
    const ofPost = targets.filter((t) => t.postId === p.id)
    // without the accounts it was taken off from
    const shown = shownTargets(ofPost).filter((t) => t.status !== 'removed')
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
            shown.flatMap((t) => {
              const platform = platforms.get(t.accountId)
              return platform ? [platform] : []
            }),
          ),
        ],
        accounts: shown.flatMap((t) => {
          const account = accounts.get(t.accountId)
          return account ? [{ ...account }] : []
        }),
        files,
        cover: (coverId !== null && fileOf(coverId)[0]) || null,
        permalinks: ofPost
          .filter((t) => OUT.has(t.status) && t.permalink !== null)
          .flatMap((t) => {
            const platform = platforms.get(t.accountId)
            return platform && t.permalink ? [{ platform, url: t.permalink }] : []
          }),
      },
    ]
  })
}
