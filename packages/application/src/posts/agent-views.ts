import { postStatusFromTargets, type Platform, type TargetStatus } from '@app/domain'
import { listProfiles } from '../accounts/index.js'
import { viewThumbnails } from '../media/index.js'
import type { McpToolContext, McpViewData } from '../mcp-tool.js'
import { momentOrNull, panelLink } from '../mcp-output.js'
import { listWorkspaces } from '../workspaces/index.js'
import { listLabels } from './labels.js'
import { getPost } from './read.js'

// What the previews in the chat show beyond a tool's answer (plan 10 Task M11): the names the
// answer carries only as ids, the thumbnails and what the person may do from the preview. Read
// with the person's rights, like the answer; never shown to the model.

/** Thumbnails of one post's preview: up to ten files. */
export const POST_VIEW_THUMBNAIL_BUDGET = 384 * 1024
/** Thumbnails of a bulk preview: the first file of each row, while they fit. */
export const BULK_VIEW_THUMBNAIL_BUDGET = 384 * 1024

export interface ViewAccount {
  id: string
  platform: Platform
  /** `@username` on Instagram, the Page's name on Facebook */
  name: string
}

/** The client's name and accounts, as the preview names them. */
export async function clientOfView(
  ctx: McpToolContext,
  clientId: string,
): Promise<{ name: string; slug: string; accounts: ViewAccount[] }> {
  const { services, call } = ctx
  const client = (await listWorkspaces(services, call.actor)).find((w) => w.id === clientId)
  const profiles = await listProfiles(services, call.actor, { workspaceId: clientId })
  return {
    name: client?.name ?? '',
    slug: client?.slug ?? '',
    accounts: profiles
      .flatMap((p) => p.accounts)
      .map((a) => ({
        id: a.id,
        platform: a.platform,
        name: a.platform === 'instagram' && a.username ? `@${a.username}` : a.name,
      })),
  }
}

/**
 * The post as the preview draws it: read again after the tool, so every tool of a post (created,
 * changed, scheduled, read) shows the same thing.
 */
export async function postViewData(
  ctx: McpToolContext,
  clientId: string,
  postId: string,
): Promise<McpViewData> {
  const { services, call } = ctx
  const post = await getPost(services, call.actor, { workspaceId: clientId, postId })
  const client = await clientOfView(ctx, clientId)
  const accounts = new Map(client.accounts.map((a) => [a.id, a]))
  const labels = new Map(
    (await listLabels(services, call.actor, { workspaceId: clientId })).items.map((l) => [l.id, l]),
  )
  const thumbnails = await viewThumbnails(
    services,
    call.actor,
    clientId,
    post.media.map((m) => m.id),
    POST_VIEW_THUMBNAIL_BUDGET,
  )
  const status = postStatusFromTargets(post.destinations.map((d) => d.status as TargetStatus))
  const when = momentOrNull(post.scheduledAt, call.organization.timeZone)
  return {
    client: { id: clientId, name: client.name },
    post: {
      id: post.id,
      version: post.version,
      type: post.type,
      status,
      when: when?.text ?? null,
      caption: post.caption,
      media: post.media.map((m) => ({
        id: m.id,
        kind: m.kind,
        width: m.width,
        height: m.height,
        thumbnail: thumbnails[m.id] ?? null,
      })),
      destinations: post.destinations.flatMap((d) => {
        const account = accounts.get(d.accountId)
        return account ? [{ platform: account.platform, name: account.name }] : []
      }),
      labels: post.labelIds.flatMap((id) => {
        const label = labels.get(id)
        return label ? [{ name: label.name, color: label.color }] : []
      }),
      agentVia: post.agentVia,
      panelUrl: panelLink(services, call, `spazi/${client.slug}/post/${post.id}`),
    },
    can: {
      // the button calls schedule_post, with the same checks as the agent's call
      schedule: status === 'draft' && when !== null && call.scopes.includes('schedule'),
    },
  }
}
