import { DomainError, type AgentScope } from '@app/domain'

/**
 * Where a request comes from: the panel, the REST API with a personal token, or an MCP agent.
 * The activity log's sources are these and the system (`AUDIT_SOURCES`).
 */
export type RequestSource = 'panel' | 'api' | 'mcp'

/** The agent behind a request: the client's name as shown («Claude») and its connection. */
export interface AgentOrigin {
  via: string
  connectionId: string
}

/**
 * What a use case knows about the request it serves. The panel's routes pass `{ ip }` alone:
 * an absent `source` is the panel. The API and the MCP server say so, with their agent.
 */
export interface RequestContext {
  ip: string | null
  source?: RequestSource
  agent?: AgentOrigin
  /**
   * What an agent or a personal token may do on this call (spec agenti e MCP §8.3), absent for
   * the panel. A use case whose effect depends on its input (a copy that also schedules, a save
   * that changes a scheduled post) asks for the scope with `assertAgentScope`; it never reaches
   * the activity log.
   */
  scopes?: readonly AgentScope[]
}

/**
 * Refuses a call of an agent or a token without `scope` (`insufficient_scope`); the panel's
 * calls, without scopes, pass.
 */
export function assertAgentScope(request: RequestContext, scope: AgentScope): void {
  if (request.scopes !== undefined && !request.scopes.includes(scope))
    throw new DomainError('FORBIDDEN', 'Il token o l’agente non ha il permesso per questa azione', {
      reason: 'insufficient_scope',
      scope,
    })
}

/** The origin fields of an activity-log entry. */
export interface AuditOrigin {
  source: RequestSource
  ip: string | null
  agent?: AgentOrigin
}

/** The one place that turns a request into the origin of its log entries. */
export function auditOrigin(request: RequestContext): AuditOrigin {
  const source = request.source ?? 'panel'
  if (request.agent !== undefined && source === 'panel') {
    // an agent's action recorded as the panel's would hide who did it
    throw new Error('a request with an agent cannot come from the panel')
  }
  return request.agent === undefined
    ? { source, ip: request.ip }
    : { source, ip: request.ip, agent: { ...request.agent } }
}
