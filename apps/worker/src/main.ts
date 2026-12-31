import { checkEncryptionKeys } from '@app/application'
import { ConfigError, PRODUCT_NAME, loadConfig } from '@app/config'
import { WORKER_BEAT_EVERY_MS, photoMaxBytesOf } from '@app/domain'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  createAdvisoryLock,
  createAvatarProcessor,
  createMediaScratch,
  createMediaTools,
  newPublicToken,
  newSha256,
  createUrlDownloader,
  createCredentialEraser,
  createFunnelProbe,
  createDb,
  createRuntime,
  createZipWriter,
  QUEUE_NAMES,
} from '@app/infrastructure'
import { createTranslate, loadItalianMessages } from './i18n.js'
import { startWorker } from './start-worker.js'

const EXIT_CONFIG = 78
/** `media.process`, `media.publish_copies` and `report.daily`. */
const INSTALLATION_LOCK_HOLDERS = 3

async function main(): Promise<void> {
  let config
  try {
    config = loadConfig('worker', process.env)
  } catch (error) {
    if (error instanceof ConfigError) {
      // the message lists variables and problems, never values
      console.error(error.message)
      process.exit(EXIT_CONFIG)
    }
    throw error
  }

  const runtime = await createRuntime(config, 'worker')
  const telegramLockDb = createDb(config.databaseUrl, {
    max: 1,
    applicationName: 'worker-telegram',
  })
  // The installation's lock holds its connection for the whole work (a conversion, a round of
  // the daily report): from a pool of its own, one connection for each queue that takes it, so
  // it never leaves the jobs without one (R1 of the tappa 8 review)
  const lockDb = createDb(config.databaseUrl, {
    max: INSTALLATION_LOCK_HOLDERS,
    applicationName: 'worker-locks',
  })
  const { logger, queue, uow, clock, ids, storage, mailer, signedTokens } = runtime
  // D-35: a key version missing or rewritten shows now, while update.sh can still put the old
  // version back, not at the first publication that needs a token
  const keys = await checkEncryptionKeys({
    uow,
    keyRing: runtime.keyRing,
    integrations: runtime.integrations,
  })
  if (keys.unreadableOrganizations.length > 0 || keys.unreadablePlatformSecrets.length > 0) {
    // ids and kinds only: never a key or a sealed value
    logger.error(
      {
        unreadableOrganizations: keys.unreadableOrganizations,
        unreadablePlatformSecrets: keys.unreadablePlatformSecrets,
      },
      'encryption keys do not open the stored values: check APP_ENCRYPTION_KEY and APP_ENCRYPTION_KEYS (docs/runbooks/rotazione-segreti.md)',
    )
    process.exit(EXIT_CONFIG)
  }
  // read once before the jobs: from now on the dispatcher asks the memory, not the database
  await mailer.isConfigured().catch(() => undefined)
  const worker = await startWorker({
    queue,
    logger,
    services: {
      uow,
      clock,
      ids,
      storage,
      uploadParts: runtime.uploadParts,
      credentials: { deleteAllCredentials: createCredentialEraser({ db: runtime.db }) },
      rateLimiter: runtime.rateLimiter,
      zip: createZipWriter(),
      mailer,
      signedTokens,
      translate: createTranslate(loadItalianMessages()),
      panel: {
        url: config.panelUrl,
        productName: PRODUCT_NAME,
        defaultTimezone: config.defaultTimezone,
      },
      connectors: runtime.connectors,
      insightsReaders: runtime.insightsReaders,
      connectionTokens: runtime.connectionTokens,
      metaReminders: {
        integrations: runtime.integrations,
        graph: { version: config.metaGraphVersion, sunset: config.metaGraphVersionSunset },
      },
      telegram: {
        api: runtime.telegram,
        integrations: runtime.integrations,
        tokens: runtime.tokens,
        // its own connection: the lock is held for the whole run of `telegram.poll` (about 55 s)
        lock: createAdvisoryLock(telegramLockDb.pool),
      },
      images: createAvatarProcessor(),
      publishing: {
        publishers: runtime.publishers,
        platformRules: runtime.platformRules,
        publishingHistory: runtime.publishingHistory,
        // Meta downloads the files from Funnel, also with a domain (MEDIA_URL); there the
        // pictures go through the tunnel first, with Funnel behind (ADR 029)
        publicUrl: config.mediaUrl,
        imagesUrl: config.tunnel ? config.publicUrl : null,
        mediaHostProbe: createFunnelProbe(config.mediaUrl),
        copiesKeptDays: config.mediaRetentionDays,
      },
      media: {
        ...createMediaTools({
          maxVideoPixels: config.media.maxVideoPixels,
          onSlowConversion: (what, durationMs) => {
            logger.warn(
              { what, durationMs },
              'video conversion out of time with medium: running again with veryfast',
            )
          },
        }),
        lock: createAdvisoryLock(lockDb.pool),
        // on the media volume, outside the storage keys: /tmp is memory in the container
        scratch: createMediaScratch({ dir: join(config.mediaRoot, 'work') }),
        newPublicToken,
        limits: { ...config.media, photoMaxBytes: photoMaxBytesOf(runtime.platformRules) },
        downloader: createUrlDownloader(),
        sha256: newSha256,
      },
    },
    heartbeatPath: process.env['WORKER_HEARTBEAT_FILE'] ?? '/tmp/worker-heartbeat',
    heartbeatEveryMs: 10_000,
    beat: {
      instance: hostname(),
      version: process.env['APP_VERSION'] ?? 'dev',
      everyMs: WORKER_BEAT_EVERY_MS,
    },
    publishConcurrency: config.workerPublishConcurrency,
    queues:
      config.workerQueues === 'all'
        ? QUEUE_NAMES
        : QUEUE_NAMES.filter((name) => config.workerQueues.includes(name)),
  })
  logger.info({}, 'worker started')
  // R9: without a public address Meta cannot fetch the files, and every destination fails
  if (config.publicUrl === null)
    logger.warn({}, 'PUBLIC_URL is empty: posts cannot be published until it is set')

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'stopping worker')
    worker
      .stop()
      .then(() => Promise.all([runtime.close(), telegramLockDb.close(), lockDb.close()]))
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error({ err: error }, 'worker did not stop cleanly')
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
