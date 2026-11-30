// The previews of an agent's actions in bulk (spec agenti e MCP §7, §8.2; plan 10 Tasks M7 and
// M8): what `preview_*` checked and showed, the only rows `confirm_*` may do. Every method names
// the agency in SQL too; row level security is the second barrier.

export type AgentPreviewKind = 'plan' | 'bulk'

export interface AgentPreviewRecord {
  id: string
  organizationId: string
  connectionId: string
  userId: string
  workspaceId: string
  kind: AgentPreviewKind
  /** the rows as checked, normalized (JSON) */
  rows: unknown[]
  createdAt: Date
  expiresAt: Date
  usedAt: Date | null
}

export interface AgentPreviewsRepository {
  insert(
    record: Omit<AgentPreviewRecord, 'createdAt' | 'usedAt'> & { createdAt: Date },
  ): Promise<void>
  /** Locked until the transaction ends: two confirmations of one preview go one at a time. */
  findForUpdate(organizationId: string, id: string): Promise<AgentPreviewRecord | null>
  /** False when it was used already. */
  markUsed(organizationId: string, id: string, at: Date): Promise<boolean>
  /**
   * Keeps only the connection's `keep` newest previews that have not expired: a connection holds a
   * few at a time, however many it asks (security review of plan 10 Tasks M7–M8).
   */
  pruneForConnection(
    organizationId: string,
    connectionId: string,
    keep: number,
    now: Date,
  ): Promise<void>
  /** The retention: previews expired before the instant, of every agency (system scope). */
  deleteExpired(before: Date): Promise<number>
}
