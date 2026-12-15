/**
 * A refusal of the browser's passkey window (WebAuthn), or of a password manager that answers
 * in its place. `browserName` is the error's name, shown to the person as the code to pass on.
 */
export class PasskeyCeremonyError extends Error {
  constructor(readonly browserName: string) {
    super(`passkey ceremony failed: ${browserName}`)
    this.name = 'PasskeyCeremonyError'
  }
}

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9]{0,39}$/

/**
 * Wraps what `navigator.credentials` threw. Read by name: an extension such as Bitwarden throws
 * from its own script, so `instanceof DOMException` misses it (prova 0.20.0, punto 19).
 */
export function ceremonyError(error: unknown): PasskeyCeremonyError {
  if (error instanceof PasskeyCeremonyError) return error
  const name =
    typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined
  return new PasskeyCeremonyError(typeof name === 'string' && SAFE_NAME.test(name) ? name : 'Error')
}

/** `NoCredential`: the browser answered without a passkey. */
const CANCEL = new Set(['NotAllowedError', 'AbortError', 'NoCredential'])

/** The person closed the window or picked nothing: say so, without a code. */
export const isPasskeyCancel = (error: unknown): boolean =>
  error instanceof PasskeyCeremonyError && CANCEL.has(error.browserName)

/** Faster than any person can close the window: the browser refused before showing it. */
const QUICK_MS = 1_000
const RETRY_AFTER_MS = 300

/**
 * Runs the ceremony again once when the browser refused at once. The usual cause is the email
 * field's request (conditional mediation) still closing in the browser or in a password manager
 * when the button opens its own; a moment later the same request goes through.
 */
export async function withQuickRetry<T>(
  attempt: () => Promise<T>,
  clock: { now: () => number; wait: (ms: number) => Promise<void> } = {
    now: () => Date.now(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  },
): Promise<T> {
  const started = clock.now()
  try {
    return await attempt()
  } catch (error) {
    if (!(error instanceof PasskeyCeremonyError) || clock.now() - started >= QUICK_MS) throw error
  }
  await clock.wait(RETRY_AFTER_MS)
  return attempt()
}
