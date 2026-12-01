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
    mediaRoot: '/media',
    storage: { driver: 'disk' },
  })
})

test('with STORAGE_DRIVER=s3 the library is read from the bucket, its keys from their files', () => {
  const read = (path: string) =>
    ({
      '/run/secrets/postgres_password': 'segreta\n',
      '/run/secrets/s3_access_key_id': 'GKprova\n',
      '/run/secrets/s3_secret_access_key': 'segreto-di-prova\n',
    })[path] ?? ''
  const config = loadBackupConfig(
    {
      BACKUP_AGE_RECIPIENT: RECIPIENT,
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'http://garage:3900',
      S3_BUCKET: 'feedway',
      S3_ACCESS_KEY_ID_FILE: '/run/secrets/s3_access_key_id',
      S3_SECRET_ACCESS_KEY_FILE: '/run/secrets/s3_secret_access_key',
    },
    read,
  )
  expect(config.storage).toEqual({
    driver: 's3',
    endpoint: 'http://garage:3900',
    bucket: 'feedway',
    region: 'auto',
    credentials: { accessKeyId: 'GKprova', secretAccessKey: 'segreto-di-prova' },
    forcePathStyle: true,
  })
})

test('s3 without its bucket and keys names what is missing, never a value', () => {
  expect(() =>
    loadBackupConfig(
      { BACKUP_AGE_RECIPIENT: RECIPIENT, STORAGE_DRIVER: 's3', S3_ENDPOINT: 'ftp://u:p@host' },
      files('segreta'),
    ),
  ).toThrow(/S3_BUCKET[\s\S]*S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY/)
  expect(() =>
    loadBackupConfig({ BACKUP_AGE_RECIPIENT: RECIPIENT, STORAGE_DRIVER: 'ftp' }, files('segreta')),
  ).toThrow(/STORAGE_DRIVER/)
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
