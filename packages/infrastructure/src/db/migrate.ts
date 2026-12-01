import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { PgBoss } from 'pg-boss'
import type { Logger } from '@app/application'
import { QUEUE_DEFAULTS, QUEUES } from '../queue/queues.js'

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('./migrations', import.meta.url))

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`

export interface RunMigrationsOptions {
  migratorUrl: string
  runtimeRole: string
  logger: Logger
}

/** Drizzle migrations, then the pg-boss schema and queues, then grants to the runtime role. Idempotent. */
export async function runMigrations(opts: RunMigrationsOptions): Promise<void> {
  const { migratorUrl, runtimeRole, logger } = opts

  const pool = new pg.Pool({ connectionString: migratorUrl, max: 1, application_name: 'migrate' })
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER })
    logger.info({}, 'database migrations applied')
  } finally {
    await pool.end()
  }

  const boss = new PgBoss({
    connectionString: migratorUrl,
    schema: 'pgboss',
    migrate: true,
    supervise: false,
    schedule: false,
    application_name: 'migrate',
    max: 2,
  })
  boss.on('error', (error) => {
    logger.error({ err: error }, 'pg-boss error during migration')
  })
  try {
    await boss.start()
    for (const { name, policy, retention, expireInSeconds } of QUEUES) {
      const options = {
        ...QUEUE_DEFAULTS,
        ...retention,
        ...(expireInSeconds !== undefined && { expireInSeconds }),
      }
      await boss.createQueue(name, { policy, ...options })
      // createQueue leaves a queue that exists as it is: a change after the first release must
      // reach it too (ADR 021); the policy cannot change
      await boss.updateQueue(name, options)
    }
  } finally {
    await boss.stop({ graceful: false })
  }
  logger.info({}, 'queue schema ready')

  const role = quoteIdent(runtimeRole)
  const grants = new pg.Pool({ connectionString: migratorUrl, max: 1, application_name: 'migrate' })
  try {
    await grants.query(`GRANT USAGE ON SCHEMA pgboss TO ${role}`)
    await grants.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO ${role}`,
    )
    await grants.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO ${role}`)
    await grants.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO ${role}`)
    // tables pg-boss creates later (queue partitions) must stay reachable
    await grants.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`,
    )
    // the audit log is append-only for the runtime role (migration 0002)
    await grants.query(`REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM ${role}`)
    // the backup's tables (plan 11, migration 0044): the backup service writes them as
    // `postgres`; the runtime role reads them and only asks for a backup
    await grants.query(
      `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_runs, restore_checks, backup_installation FROM ${role}`,
    )
    await grants.query(`REVOKE UPDATE, DELETE, TRUNCATE ON backup_requests FROM ${role}`)
    // the worker writes the night's clean-up row; nothing else touches it
    await grants.query(`REVOKE DELETE, TRUNCATE ON maintenance_runs FROM ${role}`)
    await grants.query(
      `GRANT EXECUTE ON FUNCTION audit_shorten_ips(timestamptz), audit_purge(boolean, integer), shares_active_organization(uuid, uuid), organization_count(uuid) TO ${role}`,
    )
  } finally {
    await grants.end()
  }
}
