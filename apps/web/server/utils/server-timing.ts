import type { H3Event } from 'h3'

/**
 * `Server-Timing: app;dur=<ms>`: the time from the request's arrival (00.request-id) to the
 * answer, which the load test reads (plan 11 Task 6). Only on the routes it measures.
 */
export function setServerTiming(event: H3Event): void {
  const started = event.context['startedAt'] as number | undefined
  if (started === undefined) return
  setResponseHeader(event, 'server-timing', `app;dur=${String(Date.now() - started)}`)
}
