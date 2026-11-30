import { DomainError } from '@app/domain'
import type { AgentCall } from '../mcp-tool.js'
import type { AgentPreviewKind, AgentPreviewRecord } from '../ports/agent-previews.js'
import type { Tx } from '../ports/tx.js'

// The previews of an agent's actions in bulk (spec agenti e MCP §8.2, plan 10 Tasks M7 and M8):
// `preview_*` saves the rows it checked and showed; `confirm_*` takes only a preview of the same
// connection and person, of the same kind, not expired and not used. The rows confirmed are
// those saved, never new ones from the agent.

/** How many previews a connection keeps at a time: the newest. */
export const AGENT_PREVIEWS_KEPT = 5

/** A preview lives this long: the person reads it, says yes, the agent confirms. */
export const AGENT_PREVIEW_TTL_MS = 30 * 60_000

export const previewNotFound = () =>
  new DomainError('NOT_FOUND', 'Anteprima non trovata', { reason: 'PREVIEW_NOT_FOUND' })

/** Saves the rows checked; the id is what the agent passes to the confirmation. */
export async function savePreview(
  tx: Tx,
  call: AgentCall,
  input: { id: string; kind: AgentPreviewKind; workspaceId: string; rows: unknown[]; now: Date },
): Promise<{ previewId: string; expiresAt: Date }> {
  const expiresAt = new Date(input.now.getTime() + AGENT_PREVIEW_TTL_MS)
  // a connection keeps a few previews at a time: the oldest go, so asking without end fills
  // nothing (security review of M7–M8)
  await tx.agentPreviews.pruneForConnection(
    call.organization.id,
    call.connection.id,
    AGENT_PREVIEWS_KEPT - 1,
    input.now,
  )
  await tx.agentPreviews.insert({
    id: input.id,
    organizationId: call.organization.id,
    connectionId: call.connection.id,
    userId: call.person.id,
    workspaceId: input.workspaceId,
    kind: input.kind,
    rows: input.rows,
    createdAt: input.now,
    expiresAt,
  })
  return { previewId: input.id, expiresAt }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The preview, locked and marked used in the caller's transaction: if what follows fails, the
 * transaction rolls back and the preview may be confirmed again. Another connection's, another
 * person's or another kind's is «not found», as an id of another agency.
 */
export async function takePreview(
  tx: Tx,
  call: AgentCall,
  input: { previewId: string; kind: AgentPreviewKind; now: Date },
): Promise<AgentPreviewRecord> {
  if (!UUID.test(input.previewId)) throw previewNotFound()
  const preview = await tx.agentPreviews.findForUpdate(call.organization.id, input.previewId)
  if (
    preview?.connectionId !== call.connection.id ||
    preview.userId !== call.person.id ||
    preview.kind !== input.kind
  )
    throw previewNotFound()
  if (preview.usedAt !== null)
    throw new DomainError('CONFLICT', 'Questa anteprima è già stata confermata', {
      reason: 'PREVIEW_USED',
    })
  if (preview.expiresAt <= input.now)
    throw new DomainError(
      'CONFLICT',
      'L’anteprima è scaduta: vale 30 minuti. Va rifatta e mostrata di nuovo.',
      { reason: 'PREVIEW_EXPIRED' },
    )
  if (!(await tx.agentPreviews.markUsed(call.organization.id, preview.id, input.now)))
    throw new DomainError('CONFLICT', 'Questa anteprima è già stata confermata', {
      reason: 'PREVIEW_USED',
    })
  return preview
}
