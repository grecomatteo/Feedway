import { createServer } from 'node:http'
import type { RequestListener, Server } from 'node:http'
import { ENTRY_IDLE_MS, ENTRY_SERVER_OPTIONS, withShortRequests } from './listen-entry-options'

const EXIT_START_FAILED = 1

/**
 * A listener internet reaches through a proxy (Funnel or the Cloudflare tunnel), on the panel's
 * interface: the entry is told by its port (ADR 005, ADR 029).
 */
export function listenEntry(listener: RequestListener, port: number, name = 'public host'): Server {
  const deps = useDeps()
  // internet reaches this port: a client that stops reading or sending lets go of its socket,
  // and of the file it holds open, after a minute; a slow phone line still sends a whole piece
  // of a file, and only that request may take so long
  const server = createServer({ ...ENTRY_SERVER_OPTIONS }, withShortRequests(listener))
  server.setTimeout(ENTRY_IDLE_MS, (socket) => {
    socket.destroy()
  })
  server.maxConnections = 200
  server.once('error', (error: NodeJS.ErrnoException) => {
    // the container restarts; the cause is in the log
    console.error('entry failed to start', port, error.code ?? error.message)
    process.exit(EXIT_START_FAILED)
  })
  // the same interface as the panel's listener (Nitro reads the same variables)
  const host = process.env['NITRO_HOST'] ?? process.env['HOST'] ?? undefined
  server.listen(port, host === '' ? undefined : host, () => {
    deps.logger.info({ port }, `${name} listening`)
  })
  return server
}
