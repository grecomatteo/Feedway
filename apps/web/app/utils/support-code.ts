const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOCAL = /^[A-Za-z][A-Za-z0-9]{0,39}$/

/**
 * Adds a code to the message of an unexpected error, which asks the person to pass it on: the
 * request id when the server gave one, otherwise `fallback` (the HTTP status or the browser's
 * error name), so the message never asks for a code it does not show (prova 0.20.0, punto 19).
 */
export function withSupportCode(
  message: string,
  code: string,
  requestId: unknown,
  fallback?: string,
): string {
  if (code !== 'INTERNAL') return message
  if (typeof requestId === 'string' && UUID.test(requestId))
    return `${message} Codice: ${requestId}`
  if (fallback !== undefined && LOCAL.test(fallback)) return `${message} Codice: ${fallback}`
  return message
}
