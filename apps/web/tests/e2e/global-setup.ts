import { randomBytes } from 'node:crypto'
import { startTestDatabase } from '@app/infrastructure/testing'
import { startMetaMock } from '@app/meta-mock'
import { startTelegramMock } from '@app/telegram-mock'
import { freePort, startWeb } from '../api/helpers.ts'
import { findSecretsInLog } from './log-secrets.ts'
import { E2E_PASSWORD } from './support/people.ts'

// the passwords the tests sign in with (login.spec.ts changes to the second): never in a log line
const TEST_PASSWORDS = [E2E_PASSWORD, 'tramonto-fiume-scala-violino']

/** Starts a throwaway database and the production build; the base URL goes to the tests through the environment. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const tdb = await startTestDatabase()
  // The browser opens the panel at PANEL_URL itself: signed-in requests are checked against it
  // (origin, cookies). Chromium treats localhost as secure, so the __Host- cookies are kept.
  const port = await freePort()
  const panelUrl = `http://localhost:${String(port)}`
  const encryptionKey = randomBytes(32).toString('base64')
  const authSecret = randomBytes(32).toString('base64')
  // the public entry on a port and a host name of its own (127.0.0.1, not localhost: cookies
  // ignore the port), so the client's links can be created and opened (plan 10 Task 6)
  const publicPort = await freePort()
  const publicUrl = `http://127.0.0.1:${String(publicPort)}`
  // no test talks to the real Meta (AGENTS.md): the panel calls the fake Graph API
  const meta = await startMetaMock()
  // nor to the real Telegram: the fake Bot API
  const telegram = await startTelegramMock()
  const web = await startWeb(
    {
      DATABASE_URL: tdb.runtimeUrl,
      APP_ENCRYPTION_KEY: encryptionKey,
      BETTER_AUTH_SECRET: authSecret,
      PANEL_URL: panelUrl,
      PUBLIC_URL: publicUrl,
      PUBLIC_PORT: String(publicPort),
      APP_VERSION: '0.0.0-e2e',
      META_MODE: 'mock',
      META_MOCK_URL: meta.url,
      TELEGRAM_API_URL: telegram.url,
    },
    { port },
  )
  process.env.E2E_BASE_URL = `${panelUrl}/`
  process.env.E2E_PUBLIC_URL = publicUrl
  process.env.E2E_ADMIN_URL = tdb.adminUrl
  process.env.E2E_DATABASE_URL = tdb.runtimeUrl
  // the worker does not run here: tests that need a job run it on these files themselves
  process.env.E2E_MEDIA_ROOT = web.mediaRoot
  // the account pictures' job downloads them from the fake Graph API, as the worker would
  process.env.E2E_META_MOCK_URL = meta.url
  // only to sign "Non sono stato io" links as a security email would
  process.env.E2E_ENCRYPTION_KEY = encryptionKey
  return async () => {
    await web.stop()
    await meta.stop()
    await telegram.stop()
    await tdb.stop()
    // plan 11 Task 9: everything the server logged in the run, searched for secrets
    const findings = findSecretsInLog(web.output(), [encryptionKey, authSecret, ...TEST_PASSWORDS])
    if (findings.length > 0) {
      const first = findings.slice(0, 10).map((f) => `${f.rule} (line ${String(f.line)})`)
      throw new Error(
        `${String(findings.length)} secrets in the server's log, first: ${first.join(', ')}`,
      )
    }
  }
}
