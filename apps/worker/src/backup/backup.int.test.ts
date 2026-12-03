import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import {
  backupTick,
  recordBackupBeat,
  recoverInterruptedRuns,
  type BackupDeps,
  type Logger,
} from '@app/application'
import {
  createAdvisoryLock,
  createBackupTools,
  createDb,
  createLibraryVault,
  createLocalDiskStorage,
  createUnitOfWork,
  uuidV7Generator,
  type BackupToolsOptions,
  type DbHandle,
} from '@app/infrastructure'
import {
  backupCommands,
  seed,
  startTestDatabase,
  type TestDatabase,
} from '@app/infrastructure/testing'

// The nightly backup end to end (plan 11 Task 1): a real Postgres 18, the image's pg_dump and
// pg_restore, a real age key. The copy decrypts and restores with its RLS; a dump that fails, a
// disk that fills up, no room for the test restore, two requests at once.

let tdb: TestDatabase
let handle: DbHandle
let admin: pg.Client
let root: string
let identity: string
let recipient: string
let mediaRoot: string
const commands = backupCommands()

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
}

beforeAll(async () => {
  tdb = await startTestDatabase()
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  handle = createDb(tdb.adminUrl, { max: 3, applicationName: 'backup-test' })
  root = mkdtempSync(join(tmpdir(), 'backup-test-'))
  identity = join(root, 'key.txt')
  execFileSync('age-keygen', ['-o', identity], { stdio: 'ignore' })
  recipient = /# public key: (age1\w+)/.exec(readFileSync(identity, 'utf8'))?.[1] ?? ''
  mediaRoot = mkdtempSync(join(root, 'media-'))
  // two agencies, with their people and a file each
  await seed(tdb.runtimeUrl, async (s) => {
    for (const name of ['Alfa', 'Beta']) {
      const org = await s.organization()
      const user = await s.user({ name })
      await s.member(org, user, 'owner')
      const ws = await s.workspace(org)
      const key = `org/${org}/media/x/original.jpg`
      await s.media(org, ws, { uploadedBy: user, storageKey: key })
      await createLocalDiskStorage({ root: mediaRoot }).put(key, Buffer.from(`foto di ${name}`), {
        contentType: 'image/jpeg',
      })
    }
  })
}, 180_000)

afterAll(async () => {
  await handle.close()
  await admin.end()
  await tdb.stop()
  rmSync(root, { recursive: true, force: true })
})

let backupDir: string
let workDir: string

beforeEach(async () => {
  await admin.query('delete from backup_runs')
  await admin.query('delete from backup_requests')
  backupDir = mkdtempSync(join(root, 'backups-'))
  workDir = mkdtempSync(join(root, 'work-'))
})

const port = () => Number(new URL(tdb.adminUrl).port)

function deps(at: Date, opts: Partial<BackupToolsOptions> = {}): BackupDeps {
  return {
    uow: createUnitOfWork({ db: handle.db, ids: uuidV7Generator, logger: silent }),
    clock: { now: () => at },
    lock: createAdvisoryLock(handle.pool),
    logger: silent,
    timeZone: 'Europe/Rome',
    tools: createBackupTools({
      database: {
        host: '127.0.0.1',
        port: port(),
        user: 'postgres',
        password: 'admin-test-password',
        name: 'app',
      },
      backupDir,
      workDir,
      ageRecipient: recipient,
      commands: { pgDump: commands.pgDump, pgRestore: commands.pgRestore },
      ...opts,
    }),
    library: {
      storage: createLocalDiskStorage({ root: mediaRoot }),
      vault: createLibraryVault({ backupDir, ageRecipient: recipient }),
    },
  }
}

async function runs() {
  const { rows } = await admin.query<{
    kind: string
    status: string
    verified: boolean | null
    error_code: string | null
    error_text: string | null
    dump_bytes: string | null
    free_bytes: string | null
    library_bytes: string | null
    library_files: number | null
  }>(
    'select kind, status, verified, error_code, error_text, dump_bytes, free_bytes, library_bytes, library_files from backup_runs order by started_at',
  )
  return rows
}

const files = (folder: string) =>
  existsSync(join(backupDir, folder)) ? readdirSync(join(backupDir, folder)).sort() : []

const night = new Date('2026-12-01T02:10:30Z') // 03:10 in Rome

test('the night run dumps, tests the restore, encrypts and the copy restores with its RLS', async () => {
  const started = Date.now()
  const tick = await backupTick(deps(night))
  const took = Date.now() - started
  expect(tick).toMatchObject({ outcome: 'ok', kind: 'scheduled' })
  expect(await runs()).toEqual([
    expect.objectContaining({ kind: 'scheduled', status: 'ok', verified: true, error_code: null }),
  ])
  const [run] = await runs()
  expect(Number(run?.dump_bytes)).toBeGreaterThan(1000)
  expect(Number(run?.free_bytes)).toBeGreaterThan(0)
  // the library's two files, after the database
  expect(run).toMatchObject({ library_files: 2, library_bytes: String(2 * 'foto di Alfa'.length) })
  expect(readdirSync(join(backupDir, 'library')).sort()).toEqual(['index.json', 'org'])
  const name = 'feedway-2026-12-01-0310.dump.age'
  expect(files('daily')).toEqual([name])
  // the first copy of the week and of the month: hard links, not symbolic ones
  expect(files('weekly')).toEqual([name])
  expect(files('monthly')).toEqual([name])
  expect(files('.tmp')).toEqual([])
  expect(readdirSync(workDir)).toEqual([])
  expect(readFileSync(join(backupDir, 'last_success'), 'utf8')).toBe(`${night.toISOString()}\n`)
  // readable by the owner's rclone: encrypted files 0644, folders 0755
  expect(statSync(join(backupDir, 'daily', name)).mode & 0o777).toBe(0o644)
  expect(statSync(join(backupDir, 'daily')).mode & 0o777).toBe(0o755)
  expect(statSync(join(backupDir, 'last_success')).mode & 0o777).toBe(0o644)
  // encrypted: no plain text of the dump in it
  const encrypted = readFileSync(join(backupDir, 'daily', name))
  expect(encrypted.subarray(0, 21).toString()).toBe('age-encryption.org/v1')
  expect(encrypted.includes(Buffer.from('organizations'))).toBe(false)

  // with the private key it decrypts and restores, row level security still forced
  const plain = join(root, 'decrypted.dump')
  execFileSync('age', [
    '--decrypt',
    '--identity',
    identity,
    '--output',
    plain,
    join(backupDir, 'daily', name),
  ])
  await admin.query('drop database if exists decrypted_check with (force)')
  await admin.query('create database decrypted_check')
  execFileSync(
    commands.pgRestore,
    [
      '--exit-on-error',
      '--no-password',
      '-h',
      '127.0.0.1',
      '-p',
      String(port()),
      '-U',
      'postgres',
      '-d',
      'decrypted_check',
      plain,
    ],
    { env: { ...process.env, PGPASSWORD: 'admin-test-password' } },
  )
  const restored = new pg.Client({
    connectionString: tdb.adminUrl.replace(/\/app$/, '/decrypted_check'),
  })
  await restored.connect()
  try {
    const orgs = await restored.query('select count(*)::int as n from organizations')
    expect(orgs.rows[0]).toEqual({ n: 2 })
    const forced = await restored.query<{ n: number }>(
      `select count(*)::int as n from pg_class where relname = 'workspaces' and relrowsecurity and relforcerowsecurity`,
    )
    expect(forced.rows[0]).toEqual({ n: 1 })
  } finally {
    await restored.end()
    await admin.query('drop database decrypted_check with (force)')
  }
  // the test database is gone
  const left = await admin.query(`select 1 from pg_database where datname = 'app_restore_check'`)
  expect(left.rowCount).toBe(0)
  // a small database: the time of a run, for the record of the PR
  console.info(`backup run on the test database: ${String(took)} ms`)
}, 120_000)

test('the run happens once a night, and a request makes one more', async () => {
  expect(await backupTick(deps(night))).toMatchObject({ outcome: 'ok' })
  const later = new Date(night.getTime() + 60_000)
  expect(await backupTick(deps(later))).toEqual({ outcome: 'idle' })
  // two requests at the same time: one row (the open request is unique, migration 0045), one run
  await admin.query(
    `insert into backup_requests (id, requested_at) values (gen_random_uuid(), now())
     on conflict do nothing`,
  )
  await admin.query(
    `insert into backup_requests (id, requested_at) values (gen_random_uuid(), now())
     on conflict do nothing`,
  )
  const asked = new Date(night.getTime() + 6 * 3600_000)
  expect(await backupTick(deps(asked))).toMatchObject({ outcome: 'ok', kind: 'requested' })
  expect(await backupTick(deps(new Date(asked.getTime() + 60_000)))).toEqual({ outcome: 'idle' })
  expect((await runs()).map((r) => r.kind)).toEqual(['scheduled', 'requested'])
  // the same day: one daily copy (the latest), the week's and the month's stay the first
  expect(files('daily')).toEqual(['feedway-2026-12-01-0910.dump.age'])
  expect(files('weekly')).toEqual(['feedway-2026-12-01-0310.dump.age'])
}, 120_000)

test('two runs never go at the same time', async () => {
  const [a, b] = await Promise.all([backupTick(deps(night)), backupTick(deps(night))])
  expect([a.outcome, b.outcome].sort()).toEqual(['busy', 'ok'])
  expect(await runs()).toHaveLength(1)
}, 120_000)

test('a dump that fails is a failed run, without the password in its text', async () => {
  const d = deps(night)
  const wrong = createBackupTools({
    database: {
      host: '127.0.0.1',
      port: port(),
      user: 'postgres',
      password: 'sbagliata-segreta',
      name: 'app',
    },
    backupDir,
    workDir,
    ageRecipient: recipient,
    commands: { pgDump: commands.pgDump, pgRestore: commands.pgRestore },
  })
  expect(await backupTick({ ...d, tools: wrong })).toMatchObject({ outcome: 'failed' })
  const [run] = await runs()
  expect(run).toMatchObject({ status: 'failed', error_code: 'dump_failed' })
  expect(run?.error_text).toMatch(/password/i)
  expect(run?.error_text).not.toContain('sbagliata-segreta')
  expect(files('daily')).toEqual([])
}, 120_000)

test('a library file that fails fails the run, and the database copy stays', async () => {
  const d = deps(night)
  const vault = d.library.vault
  const failing = {
    ...vault,
    write: (key: string, body: AsyncIterable<Uint8Array>) =>
      key.includes('original') ? Promise.reject(new Error('disco pieno')) : vault.write(key, body),
  }
  expect(await backupTick({ ...d, library: { ...d.library, vault: failing } })).toMatchObject({
    outcome: 'failed',
  })
  const [run] = await runs()
  expect(run).toMatchObject({ status: 'failed', error_code: 'library_failed', verified: true })
  expect(run?.error_text).toContain('2 file della libreria non copiati')
  expect(files('daily')).toEqual(['feedway-2026-12-01-0310.dump.age'])
  // not a success: the alarm of the missing backup still counts from the last good one
  expect(existsSync(join(backupDir, 'last_success'))).toBe(false)
}, 120_000)

test('failed runs that keep writing their copy do not fill the disk: past 14 copies they rotate', async () => {
  // two weeks of nights whose library always failed: each left its (verified) copy in daily/
  mkdirSync(join(backupDir, 'daily'), { recursive: true })
  for (let day = 15; day <= 28; day++)
    writeFileSync(join(backupDir, 'daily', `feedway-2026-11-${String(day)}-0310.dump.age`), 'x')
  const d = deps(night)
  const failing = {
    ...d.library.vault,
    write: () => Promise.reject(new Error('bucket rotto')),
  }
  expect(await backupTick({ ...d, library: { ...d.library, vault: failing } })).toMatchObject({
    outcome: 'failed',
  })
  // the seven newest days stay, tonight's copy among them
  expect(files('daily')).toEqual([
    'feedway-2026-11-23-0310.dump.age',
    'feedway-2026-11-24-0310.dump.age',
    'feedway-2026-11-25-0310.dump.age',
    'feedway-2026-11-26-0310.dump.age',
    'feedway-2026-11-27-0310.dump.age',
    'feedway-2026-11-28-0310.dump.age',
    'feedway-2026-12-01-0310.dump.age',
  ])
}, 120_000)

test('a disk that fills up while writing leaves no file in the rotation', async () => {
  // an age that writes half a file and stops, as on a full disk
  const fakeAge = join(root, 'age-full')
  writeFileSync(
    fakeAge,
    `#!/usr/bin/env bash\nwhile [ "$1" != "--output" ]; do shift; done\nhead -c 100 /dev/urandom > "$2"\necho "age: error: write $2: no space left on device" >&2\nexit 1\n`,
  )
  chmodSync(fakeAge, 0o755)
  const d = deps(night, {
    commands: { pgDump: commands.pgDump, pgRestore: commands.pgRestore, age: fakeAge },
  })
  expect(await backupTick(d)).toMatchObject({ outcome: 'failed' })
  expect(await runs()).toEqual([
    expect.objectContaining({ status: 'failed', error_code: 'write_failed', verified: true }),
  ])
  expect(files('daily')).toEqual([])
  expect(files('.tmp')).toEqual([])
  expect(existsSync(join(backupDir, 'last_success'))).toBe(false)
  expect(readdirSync(workDir)).toEqual([])
}, 120_000)

test('a run that cannot mark its success fails as write_failed and keeps the good copy', async () => {
  expect(await backupTick(deps(night))).toMatchObject({ outcome: 'ok' })
  // BACKUP_DIR no longer takes last_success (the prova of 0.17.0: chmod 555 on the folder)
  rmSync(join(backupDir, 'last_success'))
  mkdirSync(join(backupDir, 'last_success'))
  const asked = new Date(night.getTime() + 6 * 3600_000)
  await admin.query(
    `insert into backup_requests (id, requested_at) values (gen_random_uuid(), now())`,
  )
  expect(await backupTick(deps(asked))).toMatchObject({ outcome: 'failed', kind: 'requested' })
  const [, failed] = await runs()
  expect(failed).toMatchObject({ status: 'failed', error_code: 'write_failed' })
  expect(failed?.error_text).toContain('last_success')
  // the good copy of the night is still there: a failed run lets nothing go
  expect(files('daily')).toEqual([
    'feedway-2026-12-01-0310.dump.age',
    'feedway-2026-12-01-0910.dump.age',
  ])
}, 120_000)

test('with no room for the test restore the run is good and says the test was skipped', async () => {
  expect(
    await backupTick(deps(night, { restoreMarginBytes: Number.MAX_SAFE_INTEGER })),
  ).toMatchObject({
    outcome: 'ok',
  })
  expect(await runs()).toEqual([
    expect.objectContaining({ status: 'ok', verified: null, error_code: 'restore_check_skipped' }),
  ])
  expect(files('daily')).toHaveLength(1)
}, 120_000)

test('a run cut by a stop is closed, its leftovers go, and the night is made again', async () => {
  await admin.query(
    `insert into backup_runs (id, kind, started_at, status) values (gen_random_uuid(), 'scheduled', $1, 'running')`,
    [night],
  )
  // what the stop left: the dump in clear and the test restore's copy
  writeFileSync(join(workDir, 'feedway-1.dump'), 'in chiaro')
  await admin.query('drop database if exists app_restore_check with (force)')
  await admin.query('create database app_restore_check')
  expect(await recoverInterruptedRuns(deps(night))).toBe(1)
  expect(await runs()).toEqual([
    expect.objectContaining({ status: 'failed', error_code: 'interrupted' }),
  ])
  expect(readdirSync(workDir)).toEqual([])
  const { rows } = await admin.query(
    `select 1 from pg_database where datname = 'app_restore_check'`,
  )
  expect(rows).toEqual([])
  // the service is back an hour later: the night's copy is made now
  const back = new Date(night.getTime() + 3600_000)
  expect(await backupTick(deps(back))).toMatchObject({ outcome: 'ok', kind: 'scheduled' })
  expect(await backupTick(deps(new Date(back.getTime() + 60_000)))).toEqual({ outcome: 'idle' })
}, 120_000)

test("a failed test restore keeps no agency's row in the run's text", async () => {
  const fake = join(root, 'pg_restore-rows')
  writeFileSync(
    fake,
    [
      '#!/usr/bin/env bash',
      'echo \'pg_restore: error: COPY failed for table "posts": ERROR:  new row violates check constraint "posts_caption"\' >&2',
      "echo 'DETAIL:  Failing row contains (Didascalia segreta del cliente).' >&2",
      'echo \'CONTEXT:  COPY posts, line 1: "Didascalia segreta del cliente"\' >&2',
      'exit 1',
      '',
    ].join('\n'),
  )
  chmodSync(fake, 0o755)
  const d = deps(night, { commands: { pgDump: commands.pgDump, pgRestore: fake } })
  expect(await backupTick(d)).toMatchObject({ outcome: 'failed' })
  const [run] = await runs()
  expect(run).toMatchObject({ error_code: 'restore_check_failed' })
  expect(run?.error_text).toContain('COPY failed for table "posts"')
  expect(run?.error_text).not.toContain('Didascalia')
}, 120_000)

test('a program that hangs is stopped and the run fails', async () => {
  const fake = join(root, 'pg_dump-hangs')
  writeFileSync(fake, '#!/usr/bin/env bash\nsleep 30\n')
  chmodSync(fake, 0o755)
  const d = deps(night, {
    commands: { pgDump: fake, pgRestore: commands.pgRestore },
    stepTimeoutMs: 500,
  })
  expect(await backupTick(d)).toMatchObject({ outcome: 'failed' })
  const [run] = await runs()
  expect(run).toMatchObject({ error_code: 'dump_failed' })
  expect(run?.error_text).toContain('fermato')
  expect(readdirSync(workDir)).toEqual([])
}, 120_000)

test('the service beats in its own row', async () => {
  await admin.query(`delete from system_heartbeats where process = 'backup'`)
  await recordBackupBeat(deps(night), { instance: 'backup-1', version: '0.17.0' })
  const { rows } = await admin.query(
    `select process, instance from system_heartbeats where process = 'backup'`,
  )
  expect(rows).toEqual([{ process: 'backup', instance: 'backup-1' }])
})

test('pg_dump has the major version of the server it copies', async () => {
  const client = execFileSync(commands.pgDump, ['--version']).toString()
  const { rows } = await admin.query<{ v: string }>(
    `select current_setting('server_version_num') as v`,
  )
  const server = Math.floor(Number(rows[0]?.v) / 10_000)
  expect(/\(PostgreSQL\) (\d+)/.exec(client)?.[1]).toBe(String(server))
})
