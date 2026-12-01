import { expect, test } from 'vitest'
import { BackupConfigError, backupDatabaseUrl, loadBackupConfig } from './config.js'

const RECIPIENT = 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p'
const files = (content: string) => () => content

test('the backup reads the password of postgres from its file and has defaults for the rest', () => {
  const config = loadBackupConfig({ BACKUP_AGE_RECIPIENT: RECIPIENT }, files('segreta\n'))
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
  expect(message).toContain('POSTGRES_PASSWORD_FILE')
  expect(message).not.toContain('AGE-SECRET-KEY')
})

test('the public key is required', () => {
  expect(() => loadBackupConfig({}, files('x'))).toThrow(/BACKUP_AGE_RECIPIENT: manca/)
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
