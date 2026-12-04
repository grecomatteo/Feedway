import type { AgentScope, OrgActor } from '@app/domain'
import type { z } from 'zod'
import type { OutboxEventType, Platform, PlatformRules } from '@app/domain'
import type { CalendarModule } from './calendar-entry.js'
import type { ConnectionTokens } from './ports/connection-tokens.js'
import type { InsightsReaders } from './ports/insights-reader.js'
import type { PlatformConnectors } from './ports/platform-connector.js'
import type { NotificationKind } from './notifications/message.js'
import type { PublishingHistory } from './ports/publishing-history.js'
import type { Translate } from './ports/translator.js'
import type { Clock } from './ports/clock.js'
import type { IdGenerator } from './ports/id-generator.js'
import type { JobQueue } from './ports/job-queue.js'
import type { Logger } from './ports/logger.js'
import type { Storage } from './ports/storage.js'
import type { TokenService } from './ports/token-service.js'
import type { RateLimiter } from './ports/rate-limiter.js'
import type { UnitOfWork } from './ports/unit-of-work.js'
import type { RequestContext } from './request-context.js'

// The tools an agent calls through the MCP server (spec agenti e MCP §5.2, plan 10 Task M3).
// Each module registers its own in `module.ts`, next to its use cases; `apps/mcp` turns them into
// MCP tools. Nothing here knows the MCP SDK: a tool is a schema, a scope and a call of the same
// use case the panel's route calls.

/**
 * Who calls and with what: rebuilt at every call from the agent's connection (ADR 026), so a
 * connection revoked or reduced, a person disabled or an agency suspended count at once.
 */
export interface AgentCall {
  /** The person, as the panel's routes see them: every use case checks `can()` on it. */
  actor: OrgActor
  person: { id: string; displayName: string }
  organization: {
    id: string
    name: string
    slug: string
    /** IANA: the agency's zone, where every date of a tool is read and written (D-58). */
    timeZone: string
    settings: Record<string, unknown>
  }
  connection: {
    id: string
    clientId: string
    /** «Claude Code», «ChatGPT»: «Matteo, con Claude Code» in the activity log */
    clientName: string
  }
  /** What this call may do: the token's, still granted, within the agency's ceiling. */
  scopes: AgentScope[]
  /** The ceiling the Owner allows (`settings.agents.maxScope`). */
  maxScope: AgentScope
  /** The origin of every log entry the call writes: `mcp`, with the agent. */
  request: RequestContext
}

/** The services a tool's use cases need; it grows with the tools of tasks M4–M8. */
/** The library's file limits (the same as the media module's `ImportLimits`). */
export interface McpMediaLimits {
  maxImageBytes: number
  maxVideoBytes: number
  /** null: none */
  workspaceMaxBytes: number | null
}

export interface McpServices {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  rateLimiter: RateLimiter
  /** The panel's address: links the agent gives back to the person («apri nel pannello»). */
  panelUrl: URL
  /** The modules that put entries on the calendar (`MODULES`): what `get_calendar` shows. */
  calendarModules: readonly CalendarModule[]
  /** DEFAULT_TIMEZONE: the zone of a notification without an agency. */
  defaultTimezone: string
  logger: Logger
  /** MEDIA_MAX_* and MEDIA_WORKSPACE_MAX_BYTES: what a file brought by an agent may weigh. */
  mediaLimits: McpMediaLimits
  /** The modules' kinds of notification (`notificationKinds()`), to word them as the panel. */
  notificationKinds: ReadonlyMap<OutboxEventType, NotificationKind>
  /** The checks of the platforms (ADR 019), for a post's outcome as the panel shows it. */
  platformRules: ReadonlyMap<Platform, PlatformRules>
  publishingHistory: PublishingHistory
  /** PUBLIC_URL: where the upload links answer (`/carica/…`). */
  publicUrl: URL
  /** The token of a file's public copy, asked for when a post is scheduled (plan 07). */
  newPublicToken: () => string
  /**
   * The jobs the tools ask the worker for: a download into the library (`media.import_url`), the
   * publishing's steps, an import in bulk.
   */
  queue: Pick<JobQueue, 'send'>
  /** The library's files, read only: a thumbnail the model sees (`get_media`). */
  storage: Storage
  /** The tokens of the upload links: only their hash is stored. */
  tokens: Pick<TokenService, 'generate'>
  /** The panel's texts: the notifications read as the panel words them. */
  translate: Translate
  /**
   * What reads Meta's totals of a period Feedway lacks (plan 12b, scelta 12), as the panel's
   * statistics page does: `get_insights` and `export_insights` show the same reach.
   */
  insights: { readers: InsightsReaders; connectors: PlatformConnectors; tokens: ConnectionTokens }
}

export interface McpToolContext {
  call: AgentCall
  services: McpServices
  /** The instant of the call: «adesso» for every date the tool writes. */
  now: Date
}

/** A picture in a tool's answer, as MCP carries it. */
export interface McpImage {
  /** base64 */
  data: string
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
}

export interface McpToolAnnotations {
  /** Changes nothing the person sees (spec §8.3: previews and idempotency keys aside). */
  readOnly: boolean
  /** Schedules, cancels or deletes: the chat asks the person before calling it. */
  destructive: boolean
  /** Calling it twice with the same input changes nothing more. */
  idempotent: boolean
}

/**
 * The previews a chat with MCP Apps draws next to an answer (plan 10 Task M11): the post as it will
 * look, a client's month, the table of a bulk preview, an upload link with what arrived.
 */
export const MCP_APP_VIEWS = ['post', 'calendar', 'bulk', 'upload', 'insights'] as const
export type McpAppView = (typeof MCP_APP_VIEWS)[number]

/** What the preview shows beyond the answer: names, thumbnails, what the person may do. */
export type McpViewData = Record<string, unknown>

export interface McpToolView<I extends z.ZodType, O extends z.ZodType> {
  app: McpAppView
  /**
   * Read after the call, never kept for an idempotency key and never shown to the model (the
   * result's `_meta`): it may weigh what thumbnails weigh. A failure leaves the view without it.
   */
  data(ctx: McpToolContext, output: z.output<O>, input: z.output<I>): Promise<McpViewData>
}

export interface McpTool<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  /** `snake_case`, in English, unique (D-132 point 8): `schedule_post` */
  name: string
  /** For the person, in Italian: «Programma un post» */
  title: string
  /** For the model: what it does, when to use it, with an example; in Italian */
  description: string
  /** The scope the call needs; a read-only tool needs `read`. */
  scope: AgentScope
  annotations: McpToolAnnotations
  /** A `z.strictObject`: an unknown field is an error, never ignored. */
  input: I
  output: O
  /**
   * The answer carries a secret (an upload link's token, task M5): never kept for a key, so the
   * write takes no `idempotencyKey` and a repeated call makes a new one.
   */
  secretAnswer?: true
  /** Fields that carry a file (ChatGPT's `openai/fileParams`, task M5). */
  fileParams?: readonly string[]
  /**
   * Pictures for the model to see next to the answer (a file's thumbnail, §6.3): small, never
   * the original. Only for a read: a write's answer is kept for its idempotency key.
   */
  images?(ctx: McpToolContext, output: z.output<O>): Promise<McpImage[]>
  /** The preview of the answer, where the chat shows MCP Apps (§6.9). */
  view?: McpToolView<I, O>
  /** The modules it belongs to are on for the agency (§5.2): checked by the server. */
  run(ctx: McpToolContext, input: z.output<I>): Promise<z.input<O>>
}

/** Keeps the schemas' types while the tool is written, and erases them in the registry. */
export function defineMcpTool<I extends z.ZodType, O extends z.ZodType>(
  tool: McpTool<I, O>,
): McpTool {
  return tool
}
