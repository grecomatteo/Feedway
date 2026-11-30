import { DomainError, type DomainErrorCode } from '@app/domain'

// The one place where errors become tool results (spec agenti e MCP §9.1): the message is for the
// person, in Italian; the hint tells the agent how to put it right. Errors of the protocol (a
// malformed request, a token) are the SDK's; everything a tool meets ends here.

/** Codes the MCP server adds to the domain's. */
export type McpErrorCode =
  | DomainErrorCode
  | 'SCOPE_NOT_ALLOWED'
  | 'TOKEN_SCOPE_MISSING'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'IDEMPOTENCY_IN_PROGRESS'
  | 'PREVIEW_NOT_FOUND'
  | 'PREVIEW_USED'
  | 'PREVIEW_EXPIRED'
  | 'INTERNAL'

const HINTS: Readonly<Record<McpErrorCode, string>> = {
  NOT_FOUND:
    'Controlla l’id: cercalo di nuovo con uno strumento di ricerca o di elenco invece di riusarne uno vecchio o di un’altra agenzia.',
  FORBIDDEN:
    'La persona collegata non ha questo permesso nel pannello: non riprovare, spiega cosa manca e chi può farlo.',
  CONFLICT:
    'Lo stato è cambiato nel frattempo: rileggi i dati aggiornati e riproponi la modifica alla persona.',
  VALIDATION: 'Correggi i campi indicati e riprova; se manca un dato, chiedilo alla persona.',
  UNAUTHENTICATED: 'Il collegamento non vale più: la persona deve ricollegare Feedway.',
  RATE_LIMITED: 'Aspetta i secondi indicati in retryAfterSeconds prima di riprovare.',
  LINK_INVALID: 'Il link non vale più: chiedine uno nuovo.',
  REAUTH_REQUIRED: 'Questa azione va confermata nel pannello di Feedway.',
  REAUTH_FAILED: 'Questa azione va confermata nel pannello di Feedway.',
  SECOND_FACTOR_REQUIRED:
    'La persona deve completare la verifica in due passaggi nel pannello prima di continuare.',
  ORGANIZATION_SUSPENDED:
    'L’agenzia è sospesa: non riprovare, la persona deve contattare chi gestisce Feedway.',
  SOLE_OWNER: 'Questa azione va fatta nel pannello di Feedway.',
  LIMIT_REACHED:
    'È stato raggiunto un limite dell’agenzia: non riprovare, dillo alla persona con i numeri indicati.',
  MAIL_NOT_CONFIGURED: 'L’invio delle email non è configurato: va fatto nel pannello.',
  MAIL_SEND_FAILED: 'Il server di posta non ha risposto: riprova tra qualche minuto.',
  PLATFORM_UNAVAILABLE: 'Meta non ha risposto: riprova tra qualche minuto.',
  FILE_TOO_LARGE: 'Il file supera il peso massimo: usane uno più leggero.',
  UNSUPPORTED_FILE_TYPE:
    'Il tipo di file non è accettato: usa una foto JPEG, PNG, HEIC o un video MP4.',
  BRAND_COLOR_LOW_CONTRAST: 'Questa azione va fatta nel pannello di Feedway.',
  SCOPE_NOT_ALLOWED:
    'L’agenzia non permette questa azione agli agenti: lo decide l’Owner in Impostazioni → Agenti collegati. Non riprovare.',
  TOKEN_SCOPE_MISSING:
    'Il token personale usato non ha questo permesso: la persona ne crea uno nuovo in Il mio account → Agenti e token, con il permesso che serve. Non riprovare.',
  IDEMPOTENCY_KEY_REUSED:
    'La chiave idempotencyKey è già stata usata per una richiesta diversa: generane una nuova per ogni azione distinta.',
  IDEMPOTENCY_IN_PROGRESS:
    'La stessa richiesta è ancora in corso: aspetta qualche secondo e richiama lo strumento con la stessa chiave.',
  PREVIEW_NOT_FOUND:
    'Usa il previewId restituito dall’anteprima di questa conversazione, con lo stesso collegamento; se non lo hai, rifai l’anteprima.',
  PREVIEW_USED:
    'L’anteprima è già stata confermata: non confermarla di nuovo, controlla l’esito (get_bulk_import o list_plan).',
  PREVIEW_EXPIRED:
    'Rifai l’anteprima con gli stessi dati, mostrala di nuovo alla persona e conferma con il nuovo previewId.',
  INTERNAL:
    'Errore inatteso di Feedway: riprova una volta; se si ripete, dillo alla persona senza inventare un esito.',
}

const INTERNAL_MESSAGE = 'Si è verificato un errore inatteso in Feedway.'

/** What a failed tool call answers, in `structuredContent`. */
export interface ToolErrorBody {
  [key: string]: unknown
  code: McpErrorCode
  message: string
  hint: string
  retryAfterSeconds?: number
  issues?: { path: string; message: string }[]
}

export interface ToolErrorResult {
  [key: string]: unknown
  isError: true
  content: { type: 'text'; text: string }[]
  structuredContent: ToolErrorBody
}

export function toolError(
  code: McpErrorCode,
  message: string,
  extra: Pick<ToolErrorBody, 'retryAfterSeconds' | 'issues'> = {},
): ToolErrorResult {
  const body: ToolErrorBody = { code, message, hint: HINTS[code], ...extra }
  const lines = [`${code}: ${message}`, `Suggerimento: ${body.hint}`]
  if (extra.retryAfterSeconds !== undefined)
    lines.push(`retryAfterSeconds: ${String(extra.retryAfterSeconds)}`)
  return {
    isError: true,
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent: body,
  }
}

const MCP_REASONS: ReadonlySet<string> = new Set([
  'SCOPE_NOT_ALLOWED',
  'TOKEN_SCOPE_MISSING',
  'IDEMPOTENCY_KEY_REUSED',
  'IDEMPOTENCY_IN_PROGRESS',
  'PREVIEW_NOT_FOUND',
  'PREVIEW_USED',
  'PREVIEW_EXPIRED',
])

/**
 * A failure of a tool as its result. A domain error keeps its message and code (or the finer
 * reason the server knows); anything else is unexpected: the caller logs it, the agent learns
 * only that it happened.
 */
export function toToolError(error: unknown): { result: ToolErrorResult; unexpected: boolean } {
  if (error instanceof DomainError) {
    const reason = error.details?.['reason']
    const code =
      typeof reason === 'string' && MCP_REASONS.has(reason) ? (reason as McpErrorCode) : error.code
    const retry = error.details?.['retryAfterSeconds']
    return {
      result: toolError(code, error.message, {
        ...(typeof retry === 'number' && { retryAfterSeconds: retry }),
      }),
      unexpected: false,
    }
  }
  return { result: toolError('INTERNAL', INTERNAL_MESSAGE), unexpected: true }
}
