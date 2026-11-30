import { shareLinkState } from '@app/domain'
import type { OrganizationRecord, WorkspaceRecord } from '../ports/repositories.js'
import type { ShareLinkRecord } from '../ports/share-links.js'
import type { Tx } from '../ports/tx.js'
import type { ResolvedShareLink } from './resolve.js'

/**
 * The link, its agency and its client, read again in the agency's scope: null when the link
 * was revoked or expired, the client archived or the agency suspended since the token was
 * resolved. Every read of the public page starts here.
 */
export async function activeShareLink(
  tx: Tx,
  link: ResolvedShareLink,
  now: Date,
): Promise<{
  record: ShareLinkRecord
  organization: OrganizationRecord
  workspace: WorkspaceRecord
} | null> {
  if (link.state !== 'active') return null
  const { organizationId, workspaceId } = link
  const record = await tx.shareLinks.find({ organizationId, workspaceId }, link.linkId)
  if (!record || shareLinkState(record, now) !== 'active') return null
  const organization = await tx.organizations.findById(organizationId)
  if (organization?.status !== 'active') return null
  const workspace = await tx.workspaces.findById(organizationId, workspaceId)
  if (!workspace || workspace.archivedAt !== null) return null
  return { record, organization, workspace }
}
