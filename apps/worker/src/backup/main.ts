import { hostname } from 'node:os'
import { recordBackupBeat } from '@app/application'
import { WORKER_BEAT_EVERY_MS } from '@app/domain'
import {
  createAdvisoryLock,
  createBackupTools,
  createDb,
  createLibraryVault,
  createLogger,
  createStorage,
  createUnitOfWork,
  systemClock,
  uuidV7Generator,
} from '@app/infrastructure'
import { startDatabaseBeat, startHeartbeat } from '../heartbeat.js'
import { BackupConfigError, backupDatabaseUrl, loadBackupConfig } from './config.js'
import { startBackupLoop } from './loop.js'

// The `backup` command of the image (plan 11 P1, ADR 028): a process that stays on, makes the
// nightly copy at 03:10 and the ones asked from Piattaforma → Stato. Connected as `postgres`:
// `pg_dump` reads every agency's rows with row level security still forced in the copy.

const EXIT_CONFIG = 78

function main(): void {
  let config
  try {
    config = loadBackupConfig(process.env)
  } catch (error) {
    if (error instanceof BackupConfigError) {
      console.error(error.message)
      process.exit(EXIT_CONFIG)
    }
    throw error
  }
  const logger = createLogger({ service: 'backup', level: config.logLevel })
  // the run's lock holds one connection for the whole run; the rows and the beats use the others
  const handle = createDb(backupDatabaseUrl(config.database), { max: 3, applicationName: 'backup' })
  const uow = createUnitOfWork({ db: handle.db, ids: uuidV7Generator, logger })
  const deps = {
    uow,
    clock: systemClock,
    logger,
    timeZone: config.timeZone,
    lock: createAdvisoryLock(handle.pool),
    tools: createBackupTools({
      database: config.database,
      backupDir: config.backupDir,
      workDir: config.workDir,
      ageRecipient: config.ageRecipient,
    }),
    library: {
      storage: createStorage({ mediaRoot: config.mediaRoot, storage: config.storage }),
      vault: createLibraryVault({ backupDir: config.backupDir, ageRecipient: config.ageRecipient }),
    },
  }
  const stopFile = startHeartbeat(
    process.env['WORKER_HEARTBEAT_FILE'] ?? '/tmp/backup-heartbeat',
    10_000,
  )
  const stopBeat = startDatabaseBeat(
    () =>
      recordBackupBeat(deps, {
        instance: hostname(),
        version: process.env['APP_VERSION'] ?? 'dev',
      }),
    WORKER_BEAT_EVERY_MS,
    logger,
  )
  const stopLoop = startBackupLoop(deps)
  logger.info({ backupDir: config.backupDir, timeZone: config.timeZone }, 'backup started')

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'stopping backup')
    stopFile()
    stopBeat()
    // a run under way is not waited for: its row becomes `interrupted` at the next start, and
    // the next run removes what it left on the work volume
    void stopLoop()
    const exit = () => process.exit(0)
    setTimeout(exit, 3000).unref()
    handle.close().then(exit, exit)
  }
  process.once('SIGTERM', () => {
    shutdown('SIGTERM')
  })
  process.once('SIGINT', () => {
    shutdown('SIGINT')
  })
}

main()
