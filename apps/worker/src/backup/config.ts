import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { LogLevel } from '@app/application'
import type { StorageConfig } from '@app/config'
import type { BackupDatabase } from '@app/infrastructure'

// The backup command's settings (plan 11 P1, ADR 028): a handful of variables, read here and not
// by @app/config, which knows the app's roles. It never sees the app's secrets: only its own
// connection as `postgres` (the secret `database_backup_url`, a file of uid 10001: the password
// file of `postgres` belongs to the database's uid 70), the public key of `age` and, for the
// library's copy, the storage (the disk, read only, or the bucket's keys).

export interface BackupConfig {
  database: BackupDatabase
  backupDir: string
  workDir: string
  ageRecipient: string
  timeZone: string
  logLevel: LogLevel
  /** the library, as the app stores it (plan 11 P4) */
  mediaRoot: string
  storage: StorageConfig
}

export class BackupConfigError extends Error {}

const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/
const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']

/** Lists `VARIABLE: problem`, never a value. */
export function loadBackupConfig(
  env: NodeJS.ProcessEnv,
  readFile: (path: string) => string = (p) => readFileSync(p, 'utf8'),
): BackupConfig {
  const problems: string[] = []
  const value = (name: string, fallback?: string) => {
    const v = env[name]?.trim()
    if (v) return v
    if (fallback !== undefined) return fallback
    problems.push(`${name}: manca`)
    return ''
  }
  const dir = (name: string, fallback: string) => {
    const v = value(name, fallback)
    if (!isAbsolute(v)) problems.push(`${name}: deve essere un percorso assoluto`)
    return v
  }
  let database: BackupDatabase = { host: '', port: 5432, user: '', password: '', name: '' }
  const urlFile = value('DATABASE_BACKUP_URL_FILE', '/run/secrets/database_backup_url')
  try {
    database = parseDatabaseUrl(readFile(urlFile).replace(/\r?\n$/, ''))
  } catch (error) {
    problems.push(
      error instanceof BackupConfigError
        ? `DATABASE_BACKUP_URL_FILE: ${error.message}`
        : 'DATABASE_BACKUP_URL_FILE: il file non si legge',
    )
  }
  const ageRecipient = value('BACKUP_AGE_RECIPIENT')
  if (ageRecipient.startsWith('age1pq1'))
    // age 1.4 makes post-quantum keys by default; the image's age (Debian) does not know them
    problems.push(
      "BACKUP_AGE_RECIPIENT: è una chiave post-quantum (age1pq1…), che l'age della VPS non conosce: creane una classica con `age-keygen -pq=false`",
    )
  else if (ageRecipient && !AGE_RECIPIENT.test(ageRecipient))
    problems.push('BACKUP_AGE_RECIPIENT: non è una chiave pubblica di age (age1…)')
  const timeZone = value('TZ_DEFAULT', 'Europe/Rome')
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
  } catch {
    problems.push('TZ_DEFAULT: fuso orario sconosciuto')
  }
  const logLevel = value('LOG_LEVEL', 'info') as LogLevel
  if (!LOG_LEVELS.includes(logLevel)) problems.push('LOG_LEVEL: valore non ammesso')
  const storage = storageOf(env, readFile, value, problems)
  const config: BackupConfig = {
    database,
    backupDir: dir('BACKUP_DIR', '/backups'),
    workDir: dir('BACKUP_WORK_DIR', '/backup-work'),
    ageRecipient,
    timeZone,
    logLevel,
    mediaRoot: dir('MEDIA_ROOT', '/media'),
    storage,
  }
  if (problems.length > 0)
    throw new BackupConfigError(['Configurazione del backup non valida:', ...problems].join('\n'))
  return config
}

/** The variables of @app/config with the same meaning: `NAME` or `NAME_FILE` for the keys. */
function storageOf(
  env: NodeJS.ProcessEnv,
  readFile: (path: string) => string,
  value: (name: string, fallback?: string) => string,
  problems: string[],
): StorageConfig {
  const driver = value('STORAGE_DRIVER', 'disk')
  if (driver === 'disk') return { driver: 'disk' }
  if (driver !== 's3') {
    problems.push('STORAGE_DRIVER: deve essere disk o s3')
    return { driver: 'disk' }
  }
  const secret = (name: string) => {
    const direct = env[name]?.trim()
    const file = env[`${name}_FILE`]?.trim()
    if (direct && file) problems.push(`${name}: impostata sia come valore sia come file`)
    if (direct) return direct
    if (!file) {
      problems.push(`${name}: obbligatoria con STORAGE_DRIVER=s3`)
      return ''
    }
    try {
      const v = readFile(file).replace(/\r?\n$/, '')
      if (!v) problems.push(`${name}_FILE: il file è vuoto`)
      return v
    } catch {
      problems.push(`${name}_FILE: il file non si legge`)
      return ''
    }
  }
  const endpoint = env['S3_ENDPOINT']?.trim() || undefined
  if (endpoint !== undefined && !/^https?:\/\/[^/@\s]+(\/.*)?$/.test(endpoint))
    problems.push('S3_ENDPOINT: deve essere un indirizzo http(s) senza credenziali')
  const forcePathStyle = value('S3_FORCE_PATH_STYLE', '1')
  if (forcePathStyle !== '0' && forcePathStyle !== '1')
    problems.push('S3_FORCE_PATH_STYLE: deve essere 0 o 1')
  return {
    driver: 's3',
    endpoint,
    bucket: value('S3_BUCKET'),
    region: value('S3_REGION', 'auto'),
    credentials: {
      accessKeyId: secret('S3_ACCESS_KEY_ID'),
      secretAccessKey: secret('S3_SECRET_ACCESS_KEY'),
    },
    forcePathStyle: forcePathStyle === '1',
  }
}

/** `postgres://user:password@host:port/name`; the error never holds the URL (it has the password). */
function parseDatabaseUrl(text: string): BackupDatabase {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    throw new BackupConfigError('non è un indirizzo postgres://')
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const port = url.port === '' ? 5432 : Number(url.port)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !name)
    throw new BackupConfigError('non è un indirizzo postgres://utente:password@host/database')
  if (!url.username || !url.password) throw new BackupConfigError('mancano utente o password')
  return {
    host: url.hostname,
    port,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    name,
  }
}

/** The connection string of `postgres`, for the pool of the backup's own rows. */
export function backupDatabaseUrl(db: BackupDatabase): string {
  const enc = encodeURIComponent
  return `postgres://${enc(db.user)}:${enc(db.password)}@${db.host}:${String(db.port)}/${enc(db.name)}`
}
