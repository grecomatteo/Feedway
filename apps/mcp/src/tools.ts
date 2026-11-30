import { createHash } from 'node:crypto'
import {
  runIdempotent,
  type AgentCall,
  type Logger,
  type McpServices,
  type McpTool,
} from '@app/application'
import { agentCallLimit, DomainError, scopesUpTo, type AgentScope } from '@app/domain'
import type { McpServer, ScopeChallengeHandler } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { toToolError } from './errors.js'

// From a module's tool to an MCP tool (spec agenti e MCP §5.2, §8): the scope is checked before
// the call (a missing one asks the client to widen the grant), then the connection's limit, then
// the write runs once for its key, and every error becomes a result the agent reads.

/** What the agent may pass to any write: the same key repeats the same answer (§8.5). */
export const idempotencyKeyField = z
  .string()
  .min(8)
  .max(200)
  .regex(/^[\w.:-]+$/)
  .optional()
  .describe(
    'Una chiave unica per questa azione (per esempio un UUID). Se ripeti la chiamata con la stessa chiave e gli stessi dati, Feedway restituisce la stessa risposta senza rifare l’azione.',
  )

const isWrite = (tool: McpTool) => !tool.annotations.readOnly
/** A write whose answer is kept for its key: not one carrying a secret. */
const isKept = (tool: McpTool) => isWrite(tool) && tool.secretAnswer !== true

/** The schema the client sees: the tool's, plus the key on a write. */
export function inputSchemaOf(tool: McpTool): z.ZodObject {
  const input = tool.input as z.ZodObject
  return isKept(tool) ? input.extend({ idempotencyKey: idempotencyKeyField }) : input
}

/**
 * A canonical JSON of the input (keys in order), so the same input always hashes the same and two
 * different inputs never do. A date is its instant; any other object that is not plain (a Map, a
 * Set, a class) would lose its content in JSON, so it is refused instead of hashed as `{}`.
 */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value instanceof Date) return { $date: value.toISOString() }
  if (value !== null && typeof value === 'object') {
    const proto: unknown = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null)
      throw new TypeError('an idempotent input must be plain data')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    )
  }
  return value
}

export const inputHash = (tool: string, input: unknown): string =>
  createHash('sha256')
    .update(`${tool}\n${JSON.stringify(canonical(input))}`)
    .digest('base64url')

const SCOPE_WORDS: Readonly<Record<AgentScope, string>> = {
  read: 'vedere calendario e clienti',
  drafts: 'creare bozze e caricare file',
  schedule: 'programmare, spostare e annullare post',
  publish: 'pubblicare subito',
}

export interface ToolCallState {
  call: AgentCall
  /** The scopes of the token as granted, `offline_access` included: the base of a step-up. */
  tokenScopes: readonly string[]
  /**
   * `oauth`: an agent's connection, which can ask the person for more (step-up). `api_token`: a
   * personal token (plan 10 Task M9), whose scopes only a new token changes.
   */
  grant: 'oauth' | 'api_token'
}

/**
 * Asks the client to widen the grant (403 `insufficient_scope`, step-up) when the tool needs a
 * scope the connection lacks but the agency allows; one the agency does not allow is a result
 * the agent explains instead (`SCOPE_NOT_ALLOWED`), since signing in again would not help.
 */
function scopeChallenge(tool: McpTool, state: ToolCallState): ScopeChallengeHandler {
  return () => {
    const { call, tokenScopes } = state
    if (state.grant === 'api_token' || call.scopes.includes(tool.scope)) return undefined
    if (!scopesUpTo(call.maxScope).includes(tool.scope)) return undefined
    const scopes = [...new Set([...tokenScopes, tool.scope])] as [string, ...string[]]
    return {
      scopes,
      errorDescription: `Serve il permesso di ${SCOPE_WORDS[tool.scope]}`,
    }
  }
}

function structured(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { value }
}

/** Registers the tools on the server of one request, for the call that request carries. */
export function registerTools(
  server: McpServer,
  tools: readonly McpTool[],
  state: ToolCallState,
  deps: { services: McpServices; logger: Logger },
): void {
  const { call } = state
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: inputSchemaOf(tool),
        outputSchema: tool.output as z.ZodObject,
        annotations: {
          title: tool.title,
          readOnlyHint: tool.annotations.readOnly,
          destructiveHint: tool.annotations.destructive,
          idempotentHint: tool.annotations.idempotent,
          openWorldHint: false,
        },
        scopeChallenge: scopeChallenge(tool, state),
        ...(tool.fileParams && { _meta: { 'openai/fileParams': [...tool.fileParams] } }),
      },
      async (args: Record<string, unknown>) => {
        const started = Date.now()
        const log = deps.logger.child({
          tool: tool.name,
          organizationId: call.organization.id,
          connectionId: call.connection.id,
        })
        try {
          if (
            !call.scopes.includes(tool.scope) &&
            state.grant === 'api_token' &&
            scopesUpTo(call.maxScope).includes(tool.scope)
          )
            throw new DomainError(
              'FORBIDDEN',
              `Questo token personale non ha il permesso di ${SCOPE_WORDS[tool.scope]}.`,
              { reason: 'TOKEN_SCOPE_MISSING' },
            )
          if (!call.scopes.includes(tool.scope))
            throw new DomainError(
              'FORBIDDEN',
              `L’agenzia non permette agli agenti di ${SCOPE_WORDS[tool.scope]}.`,
              { reason: 'SCOPE_NOT_ALLOWED' },
            )
          const { limit, windowMs } = agentCallLimit(tool.scope)
          const kind = tool.scope === 'read' ? 'read' : 'write'
          const rate = await deps.services.rateLimiter.hit(
            `mcp:${call.connection.id}:${kind}`,
            limit,
            windowMs,
          )
          if (!rate.allowed)
            throw new DomainError(
              'RATE_LIMITED',
              'Troppe richieste da questo collegamento: rallenta un momento.',
              { retryAfterSeconds: Math.max(1, Math.ceil(rate.retryAfterMs / 1000)) },
            )
          const { idempotencyKey, ...input } = args
          const run = async () => {
            const output = await tool.run(
              { call, services: deps.services, now: deps.services.clock.now() },
              input,
            )
            const parsed = tool.output.parse(output)
            const images =
              tool.images && !isWrite(tool)
                ? await tool.images(
                    { call, services: deps.services, now: deps.services.clock.now() },
                    parsed,
                  )
                : []
            return {
              content: [
                { type: 'text' as const, text: JSON.stringify(parsed) },
                ...images.map((i) => ({ type: 'image' as const, ...i })),
              ],
              structuredContent: structured(parsed),
            }
          }
          const result = isKept(tool)
            ? await runIdempotent(
                { ...deps.services, logger: log },
                call,
                {
                  tool: tool.name,
                  key: typeof idempotencyKey === 'string' ? idempotencyKey : null,
                  inputHash: inputHash(tool.name, input),
                },
                run,
              )
            : await run()
          log.info({ durationMs: Date.now() - started, ok: true }, 'tool call')
          return result
        } catch (error) {
          // a use case that wants more than the tool's scope (a save of a scheduled post): for a
          // token it is the token's missing scope, as above
          const { result, unexpected } = toToolError(
            state.grant === 'api_token' &&
              error instanceof DomainError &&
              error.details?.['reason'] === 'insufficient_scope'
              ? new DomainError(error.code, error.message, { reason: 'TOKEN_SCOPE_MISSING' })
              : error,
          )
          if (unexpected) log.error({ err: error }, 'tool call failed')
          else
            log.info(
              { durationMs: Date.now() - started, ok: false, code: result.structuredContent.code },
              'tool call',
            )
          return result
        }
      },
    )
  }
}
