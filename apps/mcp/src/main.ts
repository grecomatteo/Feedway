import { createServer } from 'node:http'
import { MODULES, notificationKinds } from '@app/application'
import { ConfigError, loadConfig } from '@app/config'
import {
  createAgentTokenVerifier,
  createRuntime,
  createTokenService,
  createTranslate,
} from '@app/infrastructure'
// bundled by esbuild: the image holds only dist/
import it from '../../web/i18n/locales/it.json' with { type: 'json' }
import { mcpListener } from './node.js'
import { createMcpApp } from './server.js'

const EXIT_CONFIG = 78

async function main(): Promise<void> {
  let config
  try {
    config = loadConfig('mcp', process.env)
  } catch (error) {
    if (error instanceof ConfigError) {
      // the message lists variables and problems, never values
      console.error(error.message)
      process.exit(EXIT_CONFIG)
    }
    throw error
  }
  const runtime = await createRuntime(config, 'mcp')
  const { logger } = runtime
  const port = config.mcpPort
  if (config.publicUrl === null) {
    // Without a public address no agent can reach Feedway (nor get a token): the server stays up
    // for its health check and says so, rather than restarting in a loop
    logger.warn({}, 'PUBLIC_URL is empty: the MCP server answers nothing until it is set')
    createServer((req, res) => {
      const health = (req.url ?? '/').split('?')[0] === '/health'
      res.writeHead(health ? 200 : 503, { 'content-type': 'text/plain' })
      res.end(health ? 'ok' : 'PUBLIC_URL non impostato')
    }).listen(port, '0.0.0.0')
    return
  }
  const publicUrl = config.publicUrl
  const app = createMcpApp({
    publicUrl,
    verifier: createAgentTokenVerifier({
      db: runtime.db,
      clock: runtime.clock,
      resource: `${publicUrl.origin}/mcp`,
    }),
    tokens: createTokenService(),
    services: {
      uow: runtime.uow,
      clock: runtime.clock,
      ids: runtime.ids,
      rateLimiter: runtime.rateLimiter,
      panelUrl: config.panelUrl,
      calendarModules: MODULES,
      defaultTimezone: config.defaultTimezone,
      logger,
      mediaLimits: {
        maxImageBytes: config.media.maxImageBytes,
        maxVideoBytes: config.media.maxVideoBytes,
        workspaceMaxBytes: config.media.workspaceMaxBytes,
      },
      notificationKinds: notificationKinds(),
      platformRules: runtime.platformRules,
      publicUrl,
      publishingHistory: runtime.publishingHistory,
      newPublicToken: runtime.newPublicToken,
      queue: runtime.queue,
      storage: runtime.storage,
      tokens: runtime.tokens,
      translate: createTranslate(it),
      insights: {
        readers: runtime.insightsReaders,
        connectors: runtime.connectors,
        tokens: runtime.connectionTokens,
      },
    },
    logger,
    version: process.env['APP_VERSION'] ?? 'dev',
  })
  const open = (address: 'forwarded' | 'cloudflare', on: number) => {
    const server = createServer(mcpListener(app, { logger, origin: publicUrl.origin, address }))
    // a slow client never holds a connection for ever; an answer may take a while (a file)
    server.requestTimeout = 120_000
    server.headersTimeout = 20_000
    server.listen(on, '0.0.0.0', () => {
      logger.info({ port: on, resource: app.resource }, 'mcp server started')
    })
    return server
  }
  const servers = [open('forwarded', port)]
  // with a domain the agents reach `/mcp` on `pub.<dominio>`, through the tunnel (ADR 029)
  if (config.tunnel) servers.push(open('cloudflare', config.mcpTunnelPort))

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'stopping mcp server')
    // the calls under way finish before the pool closes; one stuck past 10 s is cut
    const closed = Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => {
              resolve()
            })
          }),
      ),
    )
    for (const server of servers) server.closeIdleConnections()
    const cut = setTimeout(() => {
      for (const server of servers) server.closeAllConnections()
    }, 10_000)
    closed
      .then(() => {
        clearTimeout(cut)
        return app.close()
      })
      .then(() => runtime.queue.stop({ graceful: true, timeoutMs: 10_000 }))
      .then(() => runtime.close())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error({ err: error }, 'mcp server did not stop cleanly')
          process.exit(1)
        },
      )
  }
  process.once('SIGTERM', () => {
    shutdown('SIGTERM')
  })
  process.once('SIGINT', () => {
    shutdown('SIGINT')
  })
}

await main()
