import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  createDb,
  createIntegrationStore,
  createKeyRing,
  createLibraryVault,
  createLocalDiskStorage,
  createLogger,
  createUnitOfWork,
  systemClock,
  uuidV7Generator,
} from '@app/infrastructure'
import { SYSTEM_PLATFORM_ACTOR, checkEncryptionKeys, rotateEncryptionKey } from '@app/application'
import { seed, startTestDatabase } from '@app/infrastructure/testing'
import type { TestDatabase } from '@app/infrastructure/testing'
import { runCli } from './cli.js'

let tdb: TestDatabase
let admin: pg.Client
let env: Record<string, string>
let mediaRoot: string

beforeAll(async () => {
  tdb = await startTestDatabase()
  mediaRoot = await mkdtemp(join(tmpdir(), 'cli-test-media-'))
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  env = {
    DATABASE_URL: tdb.runtimeUrl,
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PANEL_URL: 'https://pannello.example.ts.net',
    BOOTSTRAP_OWNER_EMAIL: 'titolare@esempio.it',
    LOG_LEVEL: 'error',
    MEDIA_ROOT: mediaRoot,
  }
})
afterAll(async () => {
  await admin.end()
  await tdb.stop()
  await rm(mediaRoot, { recursive: true, force: true })
})

function capture() {
  const out: string[] = []
  const err: string[] = []
  return {
    io: { out: (line: string) => out.push(line), err: (line: string) => err.push(line) },
    out,
    err,
  }
}

test('cli bootstrap-link prints the link once', async () => {
  const c = capture()
  expect(await runCli(['bootstrap-link'], env, c.io)).toBe(0)
  expect(c.out).toHaveLength(1)
  expect(c.out[0]).toMatch(/^https:\/\/pannello\.example\.ts\.net\/attiva\/[A-Za-z0-9_-]+$/)
})

test('cli bootstrap-link refuses once the main account exists', async () => {
  await admin.query(
    "insert into users (id, name, email, platform_role) values (gen_random_uuid(), 'A', 'a@esempio.it', 'admin')",
  )
  const c = capture()
  expect(await runCli(['bootstrap-link'], env, c.io)).toBe(1)
  expect(c.err.join('\n')).toContain('Account principale già creato')
  expect(c.out).toEqual([])
})

test('cli bootstrap-link without the owner email explains what is missing', async () => {
  const c = capture()
  const withoutOwner = { ...env, BOOTSTRAP_OWNER_EMAIL: undefined }
  expect(await runCli(['bootstrap-link'], withoutOwner, c.io)).toBe(1)
  expect(c.err.join('\n')).toContain('BOOTSTRAP_OWNER_EMAIL')
})

test('cli rejects an unknown command and a broken configuration', async () => {
  const c = capture()
  expect(await runCli(['boh'], env, c.io)).toBe(64)
  expect(c.err.join('\n')).toContain('bootstrap-link')
  expect(c.err.join('\n')).toContain('create-organization')
  expect(await runCli(['bootstrap-link'], { ...env, APP_ENCRYPTION_KEY: 'corta' }, c.io)).toBe(78)
})

test('cli reports an unexpected failure with its own exit code and no link', async () => {
  const c = capture()
  const unreachable = { ...env, DATABASE_URL: 'postgres://nessuno:nessuna@127.0.0.1:1/app' }
  expect(await runCli(['bootstrap-link'], unreachable, c.io)).toBe(70)
  expect(c.out).toEqual([])
  expect(c.err.join('\n')).toMatch(/non riuscit/i)
})

async function lastAuditAsSystem() {
  const { rows } = await admin.query<{
    action: string
    source: string
    organization_id: string | null
    actor_id: string | null
  }>(
    `select action, source, organization_id, actor_id from audit_log
      order by created_at desc, id desc limit 1`,
  )
  const row = rows[0]
  return (
    row && {
      action: row.action,
      source: row.source,
      organizationId: row.organization_id,
      actorId: row.actor_id,
    }
  )
}

async function runCliCaptured(args: string[]) {
  const c = capture()
  const exitCode = await runCli(args, env, c.io)
  return { exitCode, stdout: c.out.join('\n'), stderr: c.err.join('\n') }
}

async function organization(slug: string) {
  const { rows } = await admin.query<{
    id: string
    status: string
    limits: Record<string, unknown>
    settings: Record<string, unknown>
  }>('select id, status, limits, settings from organizations where slug = $1', [slug])
  return rows[0]
}

test('cli create-organization prints slug and link and audits as system', async () => {
  const out = await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Verdi',
    '--owner-email',
    'v@verdi.it',
  ])
  expect(out.exitCode).toBe(0)
  expect(out.stdout).toMatch(/agenzia-verdi/)
  expect(out.stdout).toMatch(/\/attiva\//)
  expect(out.stdout.split('\n')).toHaveLength(2)
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'organization.created',
    source: 'system',
    organizationId: null,
    actorId: null,
  })
  const keys = await admin.query(
    "select 1 from organization_keys k join organizations o on o.id = k.organization_id where o.slug = 'agenzia-verdi'",
  )
  expect(keys.rowCount).toBe(1)
})

test('cli create-organization with an existing owner prints only the slug', async () => {
  await admin.query(
    "insert into users (id, name, email) values (gen_random_uuid(), 'Rosa', 'rosa@esempio.it')",
  )
  const out = await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Rosa',
    '--owner-email',
    'rosa@esempio.it',
  ])
  expect(out.exitCode).toBe(0)
  expect(out.stdout).toBe('agenzia-rosa')
  expect(out.stderr).toMatch(/selettore/)
})

test('cli create-organization needs a name and an owner email', async () => {
  expect((await runCliCaptured(['create-organization', '--name', 'Senza Owner'])).exitCode).toBe(64)
  expect((await runCliCaptured(['create-organization', '--owner-email', 'a@b.it'])).exitCode).toBe(
    64,
  )
  expect((await runCliCaptured(['create-organization', '--nome', 'X'])).exitCode).toBe(64)
  const invalid = await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Errata',
    '--owner-email',
    'non-email',
  ])
  expect(invalid.exitCode).toBe(1)
  expect(invalid.stderr).toMatch(/email/i)
})

test('cli suspends and reactivates an organization by slug', async () => {
  await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Sospesa',
    '--owner-email',
    's@sospesa.it',
  ])
  const suspended = await runCliCaptured(['suspend-organization', 'agenzia-sospesa'])
  expect(suspended.exitCode).toBe(0)
  expect((await organization('agenzia-sospesa'))?.status).toBe('suspended')
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'organization.suspended',
    source: 'system',
  })
  expect((await runCliCaptured(['reactivate-organization', 'agenzia-sospesa'])).exitCode).toBe(0)
  expect((await organization('agenzia-sospesa'))?.status).toBe('active')
  const missing = await runCliCaptured(['suspend-organization', 'non-esiste'])
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr).toMatch(/non trovata/i)
  expect((await runCliCaptured(['suspend-organization'])).exitCode).toBe(64)
})

test('cli set-limits replaces the limits; an option left out is unlimited', async () => {
  await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Limiti',
    '--owner-email',
    'l@limiti.it',
  ])
  const set = await runCliCaptured([
    'set-limits',
    'agenzia-limiti',
    '--workspaces',
    '3',
    '--users',
    '10',
    '--storage-gb',
    '2',
  ])
  expect(set.exitCode).toBe(0)
  expect((await organization('agenzia-limiti'))?.limits).toEqual({
    workspaces: 3,
    users: 10,
    storage_bytes: 2 * 1024 ** 3,
  })
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'organization.limits_changed',
    source: 'system',
  })
  expect(
    (await runCliCaptured(['set-limits', 'agenzia-limiti', '--posts-per-day', '5'])).exitCode,
  ).toBe(0)
  expect((await organization('agenzia-limiti'))?.limits).toEqual({ posts_per_day: 5 })
  for (const bad of ['-1', '1.5', 'tre', ''])
    expect((await runCliCaptured(['set-limits', 'agenzia-limiti', '--users', bad])).exitCode).toBe(
      64,
    )
  expect((await organization('agenzia-limiti'))?.limits).toEqual({ posts_per_day: 5 })
})

test('cli set-modules turns the plan off and on; the other settings stay (plan 09 P2)', async () => {
  await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Moduli',
    '--owner-email',
    'm@moduli.it',
  ])
  await admin.query(
    `update organizations set settings = '{"timezone":"Europe/London"}' where slug = 'agenzia-moduli'`,
  )
  const off = await runCliCaptured(['set-modules', 'agenzia-moduli', '--plan', 'off'])
  expect(off.exitCode).toBe(0)
  expect(off.stdout).toMatch(/piano editoriale spento/)
  expect((await organization('agenzia-moduli'))?.settings).toEqual({
    timezone: 'Europe/London',
    modules: { plan: false },
  })
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'organization.settings_changed',
    source: 'system',
  })
  expect((await runCliCaptured(['set-modules', 'agenzia-moduli', '--plan', 'on'])).exitCode).toBe(0)
  expect((await organization('agenzia-moduli'))?.settings).toMatchObject({
    modules: { plan: true },
  })
  const insights = await runCliCaptured(['set-modules', 'agenzia-moduli', '--insights', 'off'])
  expect(insights.stdout).toMatch(/statistiche spente/)
  expect((await organization('agenzia-moduli'))?.settings).toMatchObject({
    modules: { plan: true, insights: false },
  })
  for (const bad of [['--plan', 'forse'], ['--insights', 'si'], ['--plan'], [], ['--altro', 'on']])
    expect((await runCliCaptured(['set-modules', 'agenzia-moduli', ...bad])).exitCode).toBe(64)
})

test('cli list-organizations shows status, usage and limits', async () => {
  await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Elenco',
    '--owner-email',
    'e@elenco.it',
  ])
  await runCliCaptured(['set-limits', 'agenzia-elenco', '--users', '4'])
  const out = await runCliCaptured(['list-organizations'])
  expect(out.exitCode).toBe(0)
  const line = out.stdout.split('\n').find((l) => l.startsWith('agenzia-elenco'))
  expect(line).toMatch(/attiva/)
  // the open Owner invite holds a seat, as the limit counts it
  expect(line).toMatch(/utenti 1\/4/)
  expect(line).toMatch(/spazi 0\/illimitati/)
})

test('cli disable-user and enable-user act on every organization', async () => {
  await admin.query(
    "insert into users (id, name, email) values (gen_random_uuid(), 'Gino', 'gino@esempio.it')",
  )
  const disabled = await runCliCaptured(['disable-user', 'GINO@esempio.it'])
  expect(disabled.exitCode).toBe(0)
  const status = async () =>
    (
      await admin.query<{ status: string }>(
        "select status from users where email = 'gino@esempio.it'",
      )
    ).rows[0]?.status
  expect(await status()).toBe('disabled')
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'user.disabled',
    source: 'system',
    organizationId: null,
  })
  expect((await runCliCaptured(['enable-user', 'gino@esempio.it'])).exitCode).toBe(0)
  expect(await status()).toBe('active')
  const missing = await runCliCaptured(['disable-user', 'nessuno@esempio.it'])
  expect(missing.exitCode).toBe(1)
  expect((await runCliCaptured(['enable-user'])).exitCode).toBe(64)
})

test('a database failure never puts the email, token hash or key material on stderr', async () => {
  for (const table of ['invites', 'organization_keys']) {
    await admin.query(
      `create function cli_test_fail() returns trigger language plpgsql as $$ begin raise exception 'guasto'; end $$`,
    )
    await admin.query(
      `create trigger cli_test_fail before insert on ${table} for each row execute function cli_test_fail()`,
    )
    try {
      const out = await runCliCaptured([
        'create-organization',
        '--name',
        `Agenzia Guasta ${table}`,
        '--owner-email',
        'segreta@guasto.it',
      ])
      expect(out.exitCode).toBe(70)
      expect(out.stdout).toBe('')
      expect(out.stderr).toMatch(/non riuscit/i)
      expect(out.stderr).not.toMatch(/segreta@guasto\.it|insert|params|\\x|v1\./i)
    } finally {
      await admin.query(`drop trigger cli_test_fail on ${table}`)
      await admin.query('drop function cli_test_fail()')
    }
  }
})

test('cli enable-user says when nothing changed, and keeps the password without a lock', async () => {
  await admin.query(
    "insert into users (id, name, email) values (gen_random_uuid(), 'Lia', 'lia@esempio.it')",
  )
  expect((await runCliCaptured(['enable-user', 'lia@esempio.it'])).stdout).toMatch(/già attivo/)
  const disabled = await runCliCaptured(['disable-user', 'lia@esempio.it'])
  expect(disabled.stdout).toMatch(/disattivato su tutte le agenzie/)
  const again = await runCliCaptured(['disable-user', 'lia@esempio.it'])
  expect(again.exitCode).toBe(0)
  expect(again.stdout).toMatch(/già disattivato/)
  const enabled = await runCliCaptured(['enable-user', 'lia@esempio.it'])
  // disabled by the platform, not locked by the person: no link, the password stays
  expect(enabled.stdout.split('\n')).toHaveLength(1)
  expect(enabled.stdout).toMatch(/riattivato/)
  expect(enabled.stderr).toBe('')

  await admin.query(
    "update users set status = 'disabled', anonymized_at = now() where email = 'lia@esempio.it'",
  )
  const anonymized = await runCliCaptured(['disable-user', 'lia@esempio.it'])
  expect(anonymized.stdout).toMatch(/anonimizzato/)
})

test('cli set-limits needs an option, and --unlimited clears every limit', async () => {
  await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Libera',
    '--owner-email',
    'x@libera.it',
  ])
  const none = await runCliCaptured(['set-limits', 'agenzia-libera'])
  expect(none.exitCode).toBe(64)
  expect(none.stderr).toMatch(/--unlimited/)
  await runCliCaptured(['set-limits', ' Agenzia-Libera ', '--users', '2'])
  expect((await organization('agenzia-libera'))?.limits).toEqual({ users: 2 })
  expect(
    (await runCliCaptured(['set-limits', 'agenzia-libera', '--unlimited', '--users', '2']))
      .exitCode,
  ).toBe(64)
  expect((await runCliCaptured(['set-limits', 'agenzia-libera', '--unlimited'])).exitCode).toBe(0)
  expect((await organization('agenzia-libera'))?.limits).toEqual({})
})

async function lockedUser(name: string) {
  const email = `${name.toLowerCase()}@esempio.it`
  const { rows } = await admin.query<{ id: string }>(
    `insert into users (id, name, email, status, disabled_at, security_locked_at)
     values (gen_random_uuid(), $1, $2, 'disabled', now(), now()) returning id`,
    [name, email],
  )
  const id = rows[0]?.id ?? ''
  await admin.query(
    `insert into accounts (id, account_id, provider_id, user_id, password, updated_at)
     values (gen_random_uuid(), $1::text, 'credential', $1::uuid, 'hash-finto', now())`,
    [id],
  )
  return { id, email }
}

test('cli enable-user after "Non sono stato io" needs --verified-by, without free text', async () => {
  const { id, email } = await lockedUser('Ada')
  const missing = await runCliCaptured(['enable-user', email])
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr).toMatch(/verificato l’identità/)
  expect(missing.stderr).toMatch(/--verified-by telefono\|di-persona\|videochiamata/)
  expect(missing.stdout).toBe('')
  const free = await runCliCaptured(['enable-user', email, '--verified-by', 'mi ha scritto'])
  expect(free.exitCode).toBe(64)
  const { rows } = await admin.query<{ status: string }>('select status from users where id = $1', [
    id,
  ])
  expect(rows[0]?.status).toBe('disabled')
})

test('cli enable-user after "Non sono stato io" sends the link to the account, not to stdout', async () => {
  const { id, email } = await lockedUser('Teo')
  const c = capture()
  const exitCode = await runCli(
    ['enable-user', email, '--verified-by', 'telefono'],
    { ...env, NODE_ENV: 'test' },
    c.io,
  )
  expect(exitCode).toBe(0)
  expect(c.out).toEqual([
    'Account riattivato: i link "Non sono stato io" precedenti non valgono più',
    "Link per la nuova password inviato all'indirizzo dell'account, valido 30 minuti",
  ])
  expect(c.err.join('\n')).toMatch(/rilancia il comando dopo aver verificato di nuovo l'identità/)
  expect(c.err.join('\n')).not.toMatch(/codice/i)
  expect([...c.out, ...c.err].join('\n')).not.toMatch(/platform\.|reset-password|hash-finto/)
  const accounts = await admin.query(
    "select 1 from accounts where user_id = $1 and provider_id = 'credential'",
    [id],
  )
  expect(accounts.rowCount).toBe(0)
  const jobs = await admin.query<{ data: { userId: string; url: string } }>(
    "select data from pgboss.job where name = 'identity.account_recovery_email'",
  )
  expect(jobs.rows.filter((j) => j.data.userId === id)).toHaveLength(1)
  const { rows: verified } = await admin.query<{ data: unknown }>(
    "select data from audit_log where action = 'user.identity_verified' and entity_id = $1",
    [id],
  )
  expect(verified.map((r) => r.data)).toEqual([{ method: 'phone_known_number' }])
})

test('cli enable-user without email prints the 30-minute link with a warning', async () => {
  const { id, email } = await lockedUser('Rita')
  const out = await runCliCaptured(['enable-user', email, '--verified-by', 'videochiamata'])
  expect(out.exitCode).toBe(0)
  const [status, link, ...rest] = out.stdout.split('\n')
  expect(status).toMatch(/riattivato/)
  expect(link).toMatch(
    /^https:\/\/pannello\.example\.ts\.net\/api\/auth\/reset-password\/platform\.[A-Za-z0-9_-]+\?callbackURL=%2Freimposta$/,
  )
  expect(rest).toEqual([])
  expect(out.stderr).toMatch(
    /vecchia password, le passkey e la verifica in due passaggi non valgono più/,
  )
  expect(out.stderr).toMatch(
    /consegnalo solo sul canale con cui hai verificato l'identità, vale 30 minuti/,
  )
  // the token appears only in the link, never on stderr
  expect(out.stderr).not.toMatch(/platform\.|hash-finto/)
  const token = new URL(link ?? '').pathname.split('/').at(-1) ?? ''
  const verification = await admin.query<{ value: string; expires_at: Date }>(
    'select value, expires_at from verifications where identifier = $1',
    [`reset-password:${token}`],
  )
  expect(verification.rows[0]?.value).toBe(id)
  const ttl = (verification.rows[0]?.expires_at.getTime() ?? 0) - Date.now()
  expect(ttl).toBeGreaterThan(29 * 60_000)
  expect(ttl).toBeLessThanOrEqual(30 * 60_000)
  const { rows: sent } = await admin.query<{ data: unknown }>(
    "select data from audit_log where action = 'auth.recovery_link_sent' and entity_id = $1",
    [id],
  )
  expect(sent.map((r) => r.data)).toEqual([{ channel: 'operator' }])
})

/** An active account that lost every way in (it still has a password row here). */
async function strandedUser(name: string) {
  const email = `${name.toLowerCase()}@esempio.it`
  const { rows } = await admin.query<{ id: string }>(
    `insert into users (id, name, email, status) values (gen_random_uuid(), $1, $2, 'active')
     returning id`,
    [name, email],
  )
  const id = rows[0]?.id ?? ''
  await admin.query(
    `insert into accounts (id, account_id, provider_id, user_id, password, updated_at)
     values (gen_random_uuid(), $1::text, 'credential', $1::uuid, 'hash-finto', now())`,
    [id],
  )
  return { id, email }
}

test('cli recover-user needs --verified-by, without free text', async () => {
  const { id, email } = await strandedUser('Liana')
  const missing = await runCliCaptured(['recover-user', email])
  expect(missing.exitCode).toBe(64)
  expect(missing.stderr).toMatch(/--verified-by telefono\|di-persona\|videochiamata/)
  const free = await runCliCaptured(['recover-user', email, '--verified-by', 'mi ha scritto'])
  expect(free.exitCode).toBe(64)
  const accounts = await admin.query('select 1 from accounts where user_id = $1', [id])
  expect(accounts.rowCount).toBe(1)
})

test('cli recover-user without email prints the 30-minute link with a warning', async () => {
  const { id, email } = await strandedUser('Nicola')
  const out = await runCliCaptured(['recover-user', email, '--verified-by', 'di-persona'])
  expect(out.exitCode).toBe(0)
  const [status, link, ...rest] = out.stdout.split('\n')
  expect(status).toMatch(/Accesso azzerato/)
  expect(link).toMatch(
    /^https:\/\/pannello\.example\.ts\.net\/api\/auth\/reset-password\/platform\.[A-Za-z0-9_-]+\?callbackURL=%2Freimposta$/,
  )
  expect(rest).toEqual([])
  expect(out.stderr).toMatch(/consegnalo solo sul canale con cui hai verificato l'identità/)
  expect(out.stderr).not.toMatch(/platform\.|hash-finto/)
  const accounts = await admin.query(
    "select 1 from accounts where user_id = $1 and provider_id = 'credential'",
    [id],
  )
  expect(accounts.rowCount).toBe(0)
  const { rows: verified } = await admin.query<{ data: unknown }>(
    "select data from audit_log where action = 'user.identity_verified' and entity_id = $1",
    [id],
  )
  expect(verified.map((r) => r.data)).toEqual([{ method: 'in_person' }])
})

// ---------------------------------------------------------------------------------------------
// mail-settings: the platform's SMTP. The password comes from stdin only.

const SMTP_PASSWORD = 'parola-del-server-di-posta'
const SET = [
  'mail-settings',
  'set',
  '--host',
  'SMTP.Feedway.test',
  '--port',
  '587',
  '--username',
  'invii@feedway.test',
  '--from',
  'avvisi@feedway.test',
]

function withStdin(secret: string) {
  const c = capture()
  const prompts: string[] = []
  return {
    ...c,
    io: {
      ...c.io,
      readSecret: (prompt: string) => {
        prompts.push(prompt)
        return Promise.resolve(secret)
      },
    },
    prompts,
  }
}

test('cli mail-settings refuses a password given as an option, before reading anything', async () => {
  for (const option of ['--password', '--password=x', '--secret', '-pass'])
    for (const sub of ['set', 'show']) {
      const c = withStdin(SMTP_PASSWORD)
      expect(await runCli(['mail-settings', sub, option, SMTP_PASSWORD], env, c.io)).toBe(64)
      expect(c.err.join('\n')).toMatch(/stdin/)
      expect(c.prompts).toEqual([])
      expect([...c.out, ...c.err].join('\n')).not.toContain(SMTP_PASSWORD)
    }
  const { rows } = await admin.query('select 1 from integrations')
  expect(rows).toHaveLength(0)
})

test('cli mail-settings show before anything is set', async () => {
  const c = capture()
  expect(await runCli(['mail-settings', 'show'], env, c.io)).toBe(0)
  expect(c.out).toEqual([])
  expect(c.err.join('\n')).toMatch(/non impostata/)
})

test('cli mail-settings set needs a password the first time', async () => {
  const c = withStdin('')
  expect(await runCli(SET, env, c.io)).toBe(1)
  expect(c.err.join('\n')).toMatch(/password/)
})

test('cli mail-settings set stores the settings, shows them without the password, audits as system', async () => {
  const c = withStdin(SMTP_PASSWORD)
  expect(await runCli(SET, env, c.io)).toBe(0)
  expect(c.prompts).toHaveLength(1)
  expect(c.out.slice(0, 7)).toEqual([
    'host\tsmtp.feedway.test',
    'porta\t587',
    'sicurezza\tSTARTTLS',
    'utente\tinvii@feedway.test',
    'mittente\tavvisi@feedway.test',
    'password\timpostata',
    'verificata\tno',
  ])
  expect([...c.out, ...c.err].join('\n')).not.toContain(SMTP_PASSWORD)
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'platform.mail_settings_changed',
    source: 'system',
    actorId: null,
  })
  const shown = capture()
  expect(await runCli(['mail-settings', 'show'], env, shown.io)).toBe(0)
  expect(shown.out.slice(0, 7)).toEqual(c.out.slice(0, 7))
  expect(shown.out.join('\n')).not.toContain(SMTP_PASSWORD)
  // at rest the password is sealed
  const { rows } = await admin.query<{ row: string }>(
    'select row_to_json(i)::text as row from integrations i',
  )
  expect(rows[0]?.row).not.toContain(SMTP_PASSWORD)
})

test('cli mail-settings set with an empty password keeps the stored one', async () => {
  const c = withStdin('')
  const args = SET.map((a) => (a === 'avvisi@feedway.test' ? 'sistema@feedway.test' : a))
  expect(await runCli(args, env, c.io)).toBe(0)
  expect(c.out).toContain('mittente\tsistema@feedway.test')
  const { rows } = await admin.query<{ data: unknown }>(
    "select data from audit_log where action = 'platform.mail_settings_changed' order by created_at desc limit 1",
  )
  expect(rows[0]?.data).toEqual({ fields: ['from'] })
})

test('cli mail-settings set checks its options', async () => {
  for (const args of [
    ['mail-settings', 'set', '--host', 'smtp.feedway.test'],
    SET.map((a) => (a === '587' ? '25' : a)),
    [...SET, '--security', 'nessuna'],
    [...SET, 'di-troppo'],
    ['mail-settings', 'boh'],
    ['mail-settings', 'test'],
  ]) {
    const c = withStdin(SMTP_PASSWORD)
    expect(await runCli(args, env, c.io), args.join(' ')).toBe(64)
    expect(c.prompts).toEqual([])
  }
  // values the adapter refuses: nothing stored, the person learns why
  const c = withStdin(SMTP_PASSWORD)
  expect(
    await runCli(
      SET.map((a) => (a === '587' ? '465' : a)).concat('--security', 'starttls'),
      env,
      c.io,
    ),
  ).toBe(1)
  expect(c.err.join('\n')).toMatch(/non valid/)
})

test('cli mail-settings test sends the test email and marks the settings verified', async () => {
  const c = capture()
  expect(
    await runCli(
      ['mail-settings', 'test', 'prova@feedway.test'],
      { ...env, NODE_ENV: 'test' },
      c.io,
    ),
  ).toBe(0)
  expect(c.out).toEqual(['Email di prova inviata: impostazioni verificate'])
  const shown = capture()
  await runCli(['mail-settings', 'show'], env, shown.io)
  expect(shown.out.find((l) => l.startsWith('verificata\t'))).toMatch(/^verificata\t\d{4}-/)
  expect(await lastAuditAsSystem()).toMatchObject({ action: 'platform.mail_test_sent' })
  const bad = capture()
  expect(await runCli(['mail-settings', 'test', 'a@b.test, c@d.test'], env, bad.io)).toBe(1)
})

test('cli anonymize-user follows the rules of "Elimina il mio account"', async () => {
  let owner = '',
    member = '',
    organizationId = ''
  await seed(tdb.runtimeUrl, async (s) => {
    organizationId = await s.organization()
    owner = await s.user({ name: 'Olga', email: 'olga@anonimizza.it' })
    member = await s.user({ name: 'Marco', email: 'marco@anonimizza.it' })
    await s.member(organizationId, owner, 'owner')
    await s.member(organizationId, member, 'member')
  })
  await admin.query(`update organizations set name = 'Agenzia Rossi' where id = $1`, [
    organizationId,
  ])

  const refused = await runCliCaptured(['anonymize-user', 'olga@anonimizza.it'])
  expect(refused.exitCode).toBe(1)
  expect(refused.stderr).toContain('Owner di Agenzia Rossi')

  const done = await runCliCaptured(['anonymize-user', 'MARCO@anonimizza.it'])
  expect(done.exitCode).toBe(0)
  expect(done.stdout).toMatch(/anonimizzato/)
  const { rows } = await admin.query<{ id: string; name: string; email: string }>(
    'select id, name, email from users where id = any($1)',
    [[owner, member]],
  )
  expect(rows.find((r) => r.id === owner)).toMatchObject({ name: 'Olga' })
  expect(rows.find((r) => r.id === member)).toMatchObject({
    name: 'Utente rimosso',
    email: `${member}@utente-rimosso.invalid`,
  })
  expect(await lastAuditAsSystem()).toMatchObject({
    action: 'user.anonymized',
    source: 'system',
    organizationId: null,
    actorId: null,
  })
})

test('cli restore-library puts the copy back in the library, with the key from stdin', async () => {
  const backupDir = await mkdtemp(join(tmpdir(), 'cli-test-backup-'))
  try {
    const keyFile = join(backupDir, 'key.txt')
    execFileSync('age-keygen', ['-o', keyFile], { stdio: 'ignore' })
    const keyText = await readFile(keyFile, 'utf8')
    const recipient = /# public key: (age1\w+)/.exec(keyText)?.[1] ?? ''
    const key = 'org/0193a1b2-0000-7000-8000-0000000000aa/media/m/original.jpg'
    const vault = createLibraryVault({ backupDir, ageRecipient: recipient })
    await vault.write(
      key,
      (async function* () {
        yield await Promise.resolve(Buffer.from('foto da rimettere'))
      })(),
    )
    await vault.writeIndex([
      {
        key,
        size: 17,
        modifiedAt: new Date().toISOString(),
        goneAt: null,
        contentType: 'image/jpeg',
      },
    ])

    const wrong = capture()
    const notAKey = { ...wrong.io, readSecret: () => Promise.resolve('non una chiave') }
    expect(await runCli(['restore-library', join(backupDir, 'library')], env, notAKey)).toBe(1)
    expect(wrong.err.join('\n')).toContain('Non è una chiave privata di age')
    expect(await runCli(['restore-library', 'relativa'], env, notAKey)).toBe(64)
    expect(
      await runCli(
        ['restore-library', join(backupDir, 'library'), '--copy-at', 'ieri'],
        env,
        notAKey,
      ),
    ).toBe(64)

    const c = capture()
    const io = { ...c.io, readSecret: () => Promise.resolve(keyText) }
    expect(await runCli(['restore-library', join(backupDir, 'library')], env, io)).toBe(0)
    expect(c.out.join('\n')).toContain('File rimessi: 1')
    const object = await createLocalDiskStorage({ root: mediaRoot }).get(key)
    expect(object?.contentType).toBe('image/jpeg')
    const chunks: Uint8Array[] = []
    for await (const chunk of object?.body ?? []) chunks.push(chunk)
    expect(Buffer.concat(chunks).toString()).toBe('foto da rimettere')
    // the key never reaches the output
    expect([...c.out, ...c.err].join('\n')).not.toContain('AGE-SECRET-KEY')

    // a second time: the file is there already
    const again = capture()
    const io2 = { ...again.io, readSecret: () => Promise.resolve(keyText) }
    expect(await runCli(['restore-library', join(backupDir, 'library')], env, io2)).toBe(0)
    expect(again.out.join('\n')).toContain('già presenti: 1')
  } finally {
    await rm(backupDir, { recursive: true, force: true })
  }
})

// restore.sh asks it on the copy before replacing anything (tappa 11 review, point 1)
test('cli check-encryption-keys says whether the keys open the sealed values, on app or a restored copy', async () => {
  const created = await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Chiavi',
    '--owner-email',
    'chiavi@esempio.it',
  ])
  expect(created.exitCode).toBe(0)
  const { id } = (await organization('agenzia-chiavi')) ?? { id: '' }
  // the agency's data key, made by its first sealed value
  const handle = createDb(tdb.runtimeUrl, { max: 1, applicationName: 'cli-test' })
  const uow = createUnitOfWork({
    db: handle.db,
    ids: uuidV7Generator,
    logger: createLogger({ service: 'cli', level: 'error' }),
  })
  const keyRing = createKeyRing({
    platformKey: Buffer.from(env['APP_ENCRYPTION_KEY'] ?? '', 'base64'),
    clock: systemClock,
  })
  await uow.runAsSystem('test', async (tx) => {
    ;(await keyRing.forOrganization(tx, id)).seal('token-meta', 'aad')
  })
  await handle.close()
  const ok = capture()
  expect(await runCli(['check-encryption-keys'], env, ok.io)).toBe(0)
  expect(ok.out).toEqual(['Le chiavi aprono tutti i dati cifrati.'])

  // the keys of another server: it says which agencies, never a key
  const other = randomBytes(32).toString('base64')
  const wrong = capture()
  expect(
    await runCli(['check-encryption-keys'], { ...env, APP_ENCRYPTION_KEY: other }, wrong.io),
  ).toBe(3)
  expect(wrong.err.join('\n')).toContain(`agenzia ${id}`)
  expect(wrong.err.join('\n')).not.toContain(other)

  // a copy of another version (a table it does not know): a failure of the query, not "other
  // keys", so restore.sh does not send the person to change keys that are right
  await admin.query('alter table organization_keys rename to organization_keys_old')
  try {
    const older = capture()
    expect(await runCli(['check-encryption-keys'], env, older.io)).toBe(70)
  } finally {
    await admin.query('alter table organization_keys_old rename to organization_keys')
  }

  // --database: the same connection to another database (here one that is not there)
  const absent = capture()
  expect(
    await runCli(['check-encryption-keys', '--database', 'app_restore_absent'], env, absent.io),
  ).toBe(70)
  // only the scripts' own databases
  for (const name of ['postgres', 'app;drop', 'template1']) {
    const refused = capture()
    expect(await runCli(['check-encryption-keys', '--database', name], env, refused.io)).toBe(64)
  }
})

// D-35 (plan 11 Task 8): a new version of APP_ENCRYPTION_KEY without losing anything
test('cli rotate-encryption-key seals everything again with the new version, and can run again', async () => {
  const created = await runCliCaptured([
    'create-organization',
    '--name',
    'Agenzia Rotazione',
    '--owner-email',
    'rotazione@esempio.it',
  ])
  expect(created.exitCode).toBe(0)
  const smtp = withStdin(SMTP_PASSWORD)
  expect(await runCli(SET, env, smtp.io)).toBe(0)

  const handle = createDb(tdb.runtimeUrl, { max: 1, applicationName: 'cli-test' })
  const uow = createUnitOfWork({
    db: handle.db,
    ids: uuidV7Generator,
    logger: createLogger({ service: 'cli', level: 'error' }),
  })
  const oldKey = Buffer.from(env['APP_ENCRYPTION_KEY'] ?? '', 'base64')
  const newKey = randomBytes(32)
  const { id: organizationId } = (await organization('agenzia-rotazione')) ?? { id: '' }
  // an agency secret sealed before the rotation, with the agency's data key
  const before = createKeyRing({ platformKey: oldKey, clock: systemClock })
  const sealed = await uow.runAsSystem('test', async (tx) =>
    (await before.forOrganization(tx, organizationId)).seal('token-meta', 'aad'),
  )

  const rotatedEnv = {
    ...env,
    APP_ENCRYPTION_KEYS: `2:${newKey.toString('base64')},1:${oldKey.toString('base64')}`,
  }
  const first = capture()
  expect(await runCli(['rotate-encryption-key'], rotatedEnv, first.io)).toBe(0)
  expect(first.out).toContain('Chiave in uso: versione 2')
  expect(first.out).toContain('Segreti della piattaforma ricifrati: 1')
  const { rows: keys } = await admin.query<{ key_enc: string }>(
    'select key_enc from organization_keys',
  )
  expect(keys.length).toBeGreaterThan(0)
  expect(keys.every((k) => k.key_enc.startsWith('v1.2.'))).toBe(true)
  const { rows: platform } = await admin.query<{ key_version: number }>(
    `select key_version from integrations where organization_id is null and kind = 'smtp'`,
  )
  expect(platform[0]?.key_version).toBe(2)
  expect(await lastAuditAsSystem()).toMatchObject({ action: 'platform.encryption_key_rotated' })
  // counts only: never a key, a sealed value or a name
  const { rows: audit } = await admin.query<{ data: Record<string, unknown> }>(
    `select data from audit_log where action = 'platform.encryption_key_rotated'
      order by created_at desc, id desc limit 1`,
  )
  expect(Object.keys(audit[0]?.data ?? {}).sort()).toEqual([
    'organizationKeys',
    'platformSecrets',
    'unreadable',
    'version',
  ])

  // run again (an interrupted rotation): nothing left
  const again = capture()
  expect(await runCli(['rotate-encryption-key'], rotatedEnv, again.io)).toBe(0)
  expect(again.out).toContain('Chiavi delle agenzie ricifrate: 0')

  // the old version gone: the agency's secret and the SMTP password still open
  const onlyNew = createKeyRing({ platformKey: [{ version: 2, key: newKey }], clock: systemClock })
  await uow.runAsSystem('test', async (tx) => {
    expect((await onlyNew.forOrganization(tx, organizationId)).open(sealed, 'aad')).toBe(
      'token-meta',
    )
    const smtpSecret = await createIntegrationStore({ keyRing: onlyNew }).platformCredentials(
      tx,
      'smtp',
    )
    expect(smtpSecret?.secret).toBe(SMTP_PASSWORD)
  })

  // a value no listed version opens is reported and left alone, with a failing exit code
  const unknown = capture()
  const other = randomBytes(32).toString('base64')
  expect(
    await runCli(
      ['rotate-encryption-key'],
      { ...env, APP_ENCRYPTION_KEY: other, APP_ENCRYPTION_KEYS: `3:${other}` },
      unknown.io,
    ),
  ).toBe(1)
  expect(unknown.err.join('\n')).toContain('segreto della piattaforma smtp')
  expect(unknown.err.join('\n')).not.toContain(SMTP_PASSWORD)

  // a rotation stopped halfway (D-35): one agency sealed again, the others not; a new run
  // finishes, and every value opens with the new version alone
  expect(
    (
      await runCliCaptured([
        'create-organization',
        '--name',
        'Agenzia Due',
        '--owner-email',
        'due@esempio.it',
      ])
    ).exitCode,
  ).toBe(0)
  const third = randomBytes(32)
  const twoAndThree = [
    { version: 3, key: third },
    { version: 2, key: newKey },
    { version: 1, key: oldKey },
  ]
  const keyRing = createKeyRing({ platformKey: twoAndThree, clock: systemClock })
  const deps = { uow, keyRing, integrations: createIntegrationStore({ keyRing }) }
  await expect(
    rotateEncryptionKey(deps, SYSTEM_PLATFORM_ACTOR, () => {
      throw new Error('interrupted')
    }),
  ).rejects.toThrow('interrupted')
  const versions = async () =>
    (await admin.query<{ key_enc: string }>('select key_enc from organization_keys')).rows.map(
      (r) => r.key_enc.split('.')[1],
    )
  expect(await versions()).toContain('3')
  expect((await versions()).some((v) => v !== '3')).toBe(true)
  const finish = capture()
  const finishEnv = {
    ...env,
    APP_ENCRYPTION_KEYS: twoAndThree
      .map((k) => `${String(k.version)}:${k.key.toString('base64')}`)
      .join(','),
  }
  expect(await runCli(['rotate-encryption-key'], finishEnv, finish.io)).toBe(0)
  expect(new Set(await versions())).toEqual(new Set(['3']))

  // the worker's start: every value opens with the configured versions, or it says which not
  const checkWith = (platformKey: { version: number; key: Buffer }[]) => {
    const ring = createKeyRing({ platformKey, clock: systemClock })
    return checkEncryptionKeys({
      uow,
      keyRing: ring,
      integrations: createIntegrationStore({ keyRing: ring }),
    })
  }
  expect(await checkWith([{ version: 3, key: third }])).toEqual({
    unreadableOrganizations: [],
    unreadablePlatformSecrets: [],
  })
  const { rows: organizations } = await admin.query<{ id: string }>(
    'select distinct organization_id as id from organization_keys',
  )
  // the version missing from the list, or another key written under its number
  for (const wrong of [[{ version: 2, key: newKey }], [{ version: 3, key: randomBytes(32) }]]) {
    const check = await checkWith(wrong)
    expect(check.unreadableOrganizations.sort()).toEqual(organizations.map((o) => o.id).sort())
    expect(check.unreadablePlatformSecrets).toEqual(['smtp'])
  }
  await handle.close()
})
