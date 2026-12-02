import { createDb } from '@app/infrastructure'

/**
 * The worker's beats, the backup's rows and the external watch are one for the whole platform:
 * the four projects, and the specs of Piattaforma → Integrazioni and → Stato, take turns.
 */
export async function oneAtATime(fn: () => Promise<void>) {
  const url = process.env.E2E_ADMIN_URL
  if (!url) throw new Error('e2e database not available')
  const db = createDb(url, { max: 1, applicationName: 'e2e-platform' })
  const client = await db.pool.connect()
  try {
    await client.query("select pg_advisory_lock(hashtext('e2e:platform-monitoring'))")
    await fn()
  } finally {
    await client.query("select pg_advisory_unlock(hashtext('e2e:platform-monitoring'))")
    client.release()
    await db.close()
  }
}
