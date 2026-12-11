import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'

/**
 * The timeouts of a listener internet reaches (listen-entry.ts). `requestTimeout` is the whole
 * request, body included: Node answers 408 to one not received in time even while its bytes keep
 * coming, so it must outlast a piece of the client's upload page (16 MiB) on a weak phone line;
 * 30 s asked for 4.5 Mbit/s (review of the 0.20.0). A client that stops sending is let go by the
 * idle timeout instead, and a slow start by `headersTimeout`.
 */
export const ENTRY_SERVER_OPTIONS = {
  headersTimeout: 20_000,
  requestTimeout: 10 * 60_000,
} as const

/** A socket with nothing coming or going for this long is closed. */
export const ENTRY_IDLE_MS = 60_000

/** The requests but a file sent to an upload link: their body arrives within this time. */
export const ENTRY_SHORT_REQUEST_MS = 30_000

/** A file to an upload link: the only request that may take the long `requestTimeout`. */
const LONG_REQUEST = /^\/carica\/[^/?]+\/file(?:\?|$)/

/**
 * The listener with the short deadline for every request but a file to an upload link: a
 * client sending a byte now and then must not hold one of the entry's sockets for ten minutes
 * with a password, an OAuth form or a request that asks for nothing long (review 0.20.0).
 */
export function withShortRequests(listener: RequestListener, shortMs = ENTRY_SHORT_REQUEST_MS) {
  return (req: IncomingMessage, res: ServerResponse) => {
    if (!(req.method === 'PUT' && LONG_REQUEST.test(req.url ?? ''))) {
      const timer = setTimeout(() => {
        if (!req.complete) req.socket.destroy()
      }, shortMs)
      timer.unref()
      const done = () => {
        clearTimeout(timer)
      }
      res.once('close', done)
      req.once('end', done)
    }
    listener(req, res)
  }
}
