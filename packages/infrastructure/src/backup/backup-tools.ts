import { spawn } from 'node:child_process'
import {
  chmod,
  link,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import {
  BackupStepError,
  type BackupTools,
  type DumpExpectation,
  type DumpFile,
  type RestoreCheckResult,
} from '@app/application'
import { BACKUP_FOLDERS, type BackupFolder } from '@app/domain'
import pg from 'pg'

// The files of the nightly backup (plan 11 Task 1, ADR 028): `pg_dump` as `postgres` (row level
// security stays forced in the copy: the superuser only reads past it), a test restore in a
// database of its own, `age` towards the installation's public key. The dump in clear stays on
// the work volume (`workDir`), never in BACKUP_DIR (rclone takes that to Google Drive) nor in
// /tmp (memory in the container). Files reach their folder whole: a temporary name in
// `BACKUP_DIR/.tmp` (same disk, out of rclone), then a rename.

/** The tables whose rows the test restore compares (plan 11 Task 1). */
export const CHECKED_TABLES = ['organizations', 'users', 'posts', 'post_targets', 'media'] as const
export const RESTORE_CHECK_DATABASE = 'app_restore_check'
const TMP = '.tmp'
const STDERR_MAX = 16_384
/** Room asked on top of the database for the test restore. */
const RESTORE_MARGIN_BYTES = 256 * 1024 * 1024

export interface BackupDatabase {
  host: string
  port: number
  user: string
  password: string
  name: string
}

export interface BackupToolsOptions {
  database: BackupDatabase
  /** BACKUP_DIR, the folder rclone takes to Google Drive */
  backupDir: string
  /** the work volume, for the dump in clear */
  workDir: string
  /** BACKUP_AGE_RECIPIENT, the public key written by install.sh */
  ageRecipient: string
  /** the programs, for the tests (a fake `age` that fails half way) */
  commands?: Partial<Record<'pgDump' | 'pgRestore' | 'age' | 'nice', string>>
  /** Room asked on top of the database for the test restore (the tests ask for a lot). */
  restoreMarginBytes?: number
}

interface Ran {
  code: number | null
  stderr: string
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<Ran> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < STDERR_MAX) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      resolve({ code: null, stderr: error.message })
    })
    child.on('close', (code) => {
      resolve({ code, stderr })
    })
  })
}

export function createBackupTools(opts: BackupToolsOptions): BackupTools {
  const { database: db, backupDir, workDir } = opts
  const cmd = {
    pgDump: opts.commands?.pgDump ?? 'pg_dump',
    pgRestore: opts.commands?.pgRestore ?? 'pg_restore',
    age: opts.commands?.age ?? 'age',
    nice: opts.commands?.nice ?? 'nice',
  }
  // the password goes to the programs in their environment, never in their arguments
  const pgEnv = { ...process.env, PGPASSWORD: db.password, PGCONNECT_TIMEOUT: '10' }
  const connection = (name: string) => [
    '--no-password',
    '--host',
    db.host,
    '--port',
    String(db.port),
    '--username',
    db.user,
    '--dbname',
    name,
  ]
  /** A short text without the password, the last lines (the reason is at the end). */
  const clean = (text: string) =>
    (db.password ? text.split(db.password).join('***') : text)
      .trim()
      .split('\n')
      .slice(-4)
      .join(' ')
      .slice(0, 400)
  const client = async (name: string) => {
    const c = new pg.Client({ ...db, database: name, connectionTimeoutMillis: 10_000 })
    c.on('error', () => undefined)
    await c.connect()
    return c
  }
  const folder = async (name: string) => {
    const dir = join(backupDir, name)
    await mkdir(dir, { recursive: true })
    // rclone runs as the owner's user: the copies are encrypted, so everyone may read them
    await chmod(dir, 0o755)
    return dir
  }
  const nice = (command: string, args: readonly string[]) =>
    run(cmd.nice, ['-n', '10', command, ...args], pgEnv)

  async function expectation(c: pg.Client): Promise<DumpExpectation & { size: number }> {
    const counts = CHECKED_TABLES.map((t) => `(select count(*) from ${t})::bigint as ${t}`)
    const res = await c.query<Record<string, string>>(
      `select ${counts.join(', ')},
        (select count(*) from pg_policies where schemaname = 'public')::bigint as policies,
        (select count(*) from pg_class k join pg_namespace n on n.oid = k.relnamespace
          where n.nspname = 'public' and k.relkind in ('r', 'p') and k.relforcerowsecurity)::bigint as forced,
        pg_database_size(current_database())::bigint as size`,
    )
    const row = res.rows[0] ?? {}
    return {
      rows: Object.fromEntries(CHECKED_TABLES.map((t) => [t, Number(row[t])])),
      policies: Number(row['policies']),
      forced: Number(row['forced']),
      size: Number(row['size']),
    }
  }

  let databaseSize = 0

  return {
    async disk() {
      const s = await statfs(backupDir)
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize }
    },

    async dump() {
      await mkdir(workDir, { recursive: true })
      // what a run that stopped half way left
      for (const name of await readdir(workDir))
        if (name.endsWith('.dump')) await rm(join(workDir, name), { force: true })
      const path = join(workDir, `feedway-${String(Date.now())}.dump`)
      let c: pg.Client
      try {
        c = await client(db.name)
      } catch (error) {
        throw new BackupStepError('dump_failed', clean(`connessione al database: ${String(error)}`))
      }
      try {
        // one snapshot for the counts and the dump: the test restore must find the same rows
        await c.query('begin isolation level repeatable read read only')
        const snap = await c.query<{ id: string }>('select pg_export_snapshot() as id')
        const { size, ...expected } = await expectation(c)
        databaseSize = size
        const ran = await nice(cmd.pgDump, [
          '--format=custom',
          `--snapshot=${snap.rows[0]?.id ?? ''}`,
          '--file',
          path,
          ...connection(db.name),
        ])
        await c.query('commit')
        if (ran.code !== 0) {
          await rm(path, { force: true })
          throw new BackupStepError('dump_failed', clean(ran.stderr) || 'pg_dump non è riuscito')
        }
        return { path, bytes: (await stat(path)).size, expected }
      } catch (error) {
        await rm(path, { force: true })
        if (error instanceof BackupStepError) throw error
        throw new BackupStepError('dump_failed', clean(String(error)))
      } finally {
        await c.end().catch(() => undefined)
      }
    },

    async restoreCheck(dump: DumpFile): Promise<RestoreCheckResult> {
      // the copy doubles the database for a few minutes, on the same disk as the volumes
      const s = await statfs(workDir)
      if (
        s.bavail * s.bsize <
        databaseSize * 1.2 + (opts.restoreMarginBytes ?? RESTORE_MARGIN_BYTES)
      )
        return { outcome: 'skipped' }
      let admin: pg.Client
      try {
        admin = await client(db.name)
      } catch (error) {
        return { outcome: 'failed', text: clean(`connessione al database: ${String(error)}`) }
      }
      const drop = () =>
        admin.query(`drop database if exists ${RESTORE_CHECK_DATABASE} with (force)`)
      try {
        await drop()
        await admin.query(`create database ${RESTORE_CHECK_DATABASE}`)
        const ran = await nice(cmd.pgRestore, [
          '--exit-on-error',
          ...connection(RESTORE_CHECK_DATABASE),
          dump.path,
        ])
        if (ran.code !== 0)
          return { outcome: 'failed', text: clean(ran.stderr) || 'pg_restore non è riuscito' }
        const restored = await client(RESTORE_CHECK_DATABASE)
        let got: DumpExpectation
        try {
          got = await expectation(restored)
        } finally {
          await restored.end().catch(() => undefined)
        }
        const differences = [
          ...CHECKED_TABLES.filter((t) => got.rows[t] !== dump.expected.rows[t]).map(
            (t) => `${t}: ${String(got.rows[t])} righe invece di ${String(dump.expected.rows[t])}`,
          ),
          ...(got.policies !== dump.expected.policies || got.policies === 0
            ? [`politiche RLS: ${String(got.policies)} invece di ${String(dump.expected.policies)}`]
            : []),
          ...(got.forced !== dump.expected.forced || got.forced === 0
            ? [
                `tabelle con RLS forzata: ${String(got.forced)} invece di ${String(dump.expected.forced)}`,
              ]
            : []),
        ]
        if (differences.length > 0)
          return {
            outcome: 'failed',
            text: `la copia ripristinata non torna: ${differences.join('; ')}`,
          }
        return { outcome: 'ok', tablesChecked: CHECKED_TABLES.length }
      } catch (error) {
        return { outcome: 'failed', text: clean(String(error)) }
      } finally {
        await drop().catch(() => undefined)
        await admin.end().catch(() => undefined)
      }
    },

    async store(dump, name) {
      const tmpDir = await folder(TMP)
      const daily = await folder('daily')
      const partial = join(tmpDir, `${name}.partial`)
      // what a run that stopped half way left
      for (const old of await readdir(tmpDir))
        if (old.endsWith('.partial')) await rm(join(tmpDir, old), { force: true })
      try {
        const ran = await run(
          cmd.age,
          ['--encrypt', '--recipient', opts.ageRecipient, '--output', partial, dump.path],
          process.env,
        )
        if (ran.code !== 0) {
          const text = clean(ran.stderr) || 'age non è riuscito'
          throw new BackupStepError(
            /no space/i.test(text) ? 'write_failed' : 'encrypt_failed',
            text,
          )
        }
        await chmod(partial, 0o644)
        // on the disk before the rename: a crash never leaves a short file under the real name
        const handle = await open(partial, 'r')
        try {
          await handle.sync()
        } finally {
          await handle.close()
        }
        await rename(partial, join(daily, name))
      } catch (error) {
        await rm(partial, { force: true })
        if (error instanceof BackupStepError) throw error
        throw new BackupStepError('write_failed', clean(String(error)))
      }
    },

    async copies() {
      const entries = await Promise.all(
        BACKUP_FOLDERS.map(async (f) => [f, await readdir(await folder(f))] as const),
      )
      return Object.fromEntries(entries) as Record<BackupFolder, string[]>
    },

    async link(name, to) {
      try {
        await link(join(await folder('daily'), name), join(await folder(to), name))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
          throw new BackupStepError('write_failed', clean(String(error)))
      }
    },

    async remove(from, name) {
      await rm(join(backupDir, from, name), { force: true })
    },

    async markSuccess(at) {
      const tmp = join(await folder(TMP), 'last_success')
      await writeFile(tmp, `${at.toISOString()}\n`, { mode: 0o644 })
      await chmod(tmp, 0o644)
      await rename(tmp, join(backupDir, 'last_success'))
    },

    async discard(dump) {
      await rm(dump.path, { force: true }).catch(() => undefined)
    },
  }
}
