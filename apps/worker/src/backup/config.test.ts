import { expect, test } from 'vitest'
import { BackupConfigError, backupDatabaseUrl, loadBackupConfig } from './config.js'

const RECIPIENT = 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p'
const files = (content: string) => () => content

const URL_FILE = 'postgres://postgres:segreta@postgres:5432/app\n'

test('the backup reads its connection from its own secret and has defaults for the rest', () => {
  const read = (path: string) => {
    expect(path).toBe('/run/secrets/database_backup_url')
    return URL_FILE
  }
  const config = loadBackupConfig({ BACKUP_AGE_RECIPIENT: RECIPIENT }, read)
  expect(config).toEqual({
    database: { host: 'postgres', port: 5432, user: 'postgres', password: 'segreta', name: 'app' },
    backupDir: '/backups',
    workDir: '/backup-work',
    ageRecipient: RECIPIENT,
    timeZone: 'Europe/Rome',
    logLevel: 'info',
  })
})

test('the errors name the variables, never their values', () => {
  let error: unknown
  try {
    loadBackupConfig(
      {
        BACKUP_AGE_RECIPIENT: 'AGE-SECRET-KEY-1NONLACHIAVE',
        BACKUP_DIR: 'relativa',
        TZ_DEFAULT: 'Marte/Base',
      },
      () => {
        throw new Error('ENOENT')
      },
    )
  } catch (e) {
    error = e
  }
  expect(error).toBeInstanceOf(BackupConfigError)
  const message = (error as Error).message
  expect(message).toContain('BACKUP_AGE_RECIPIENT')
  expect(message).toContain('BACKUP_DIR')
  expect(message).toContain('TZ_DEFAULT')
  expect(message).toContain('DATABASE_BACKUP_URL_FILE')
  expect(message).not.toContain('AGE-SECRET-KEY')
})

test('the public key is required', () => {
  expect(() => loadBackupConfig({}, files(URL_FILE))).toThrow(/BACKUP_AGE_RECIPIENT: manca/)
})

test('a connection that is not a postgres URL is refused without showing it', () => {
  for (const wrong of ['segreta', 'mysql://u:segreta@h/app', 'postgres://postgres@h/app']) {
    let message = ''
    try {
      loadBackupConfig({ BACKUP_AGE_RECIPIENT: RECIPIENT }, files(wrong))
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain('DATABASE_BACKUP_URL_FILE')
    expect(message).not.toContain('segreta')
  }
  const encoded = loadBackupConfig(
    { BACKUP_AGE_RECIPIENT: RECIPIENT },
    files('postgres://postgres:a%2Fb%40c@db:6543/altro'),
  )
  expect(encoded.database).toEqual({
    host: 'db',
    port: 6543,
    user: 'postgres',
    password: 'a/b@c',
    name: 'altro',
  })
})

test('the connection string escapes the password', () => {
  expect(
    backupDatabaseUrl({
      host: 'postgres',
      port: 5432,
      user: 'postgres',
      password: 'a/b@c',
      name: 'app',
    }),
  ).toBe('postgres://postgres:a%2Fb%40c@postgres:5432/app')
})
