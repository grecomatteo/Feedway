import { expect, test } from 'vitest'
import { ConfigError, loadConfig } from './env.js'

const validWebEnv: Record<string, string | undefined> = {
  DATABASE_URL: 'postgres://app_runtime:p@postgres:5432/app',
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PANEL_URL: 'http://localhost:3000',
  BETTER_AUTH_SECRET: Buffer.alloc(32, 9).toString('base64'),
}

function catchConfigError(fn: () => unknown): ConfigError {
  try {
    fn()
  } catch (e) {
    if (e instanceof ConfigError) return e
    throw e
  }
  throw new Error('expected ConfigError')
}

const issuesOf = (env: Record<string, string | undefined>) =>
  catchConfigError(() => loadConfig('web', env)).issues

test('valid web env parses with defaults', () => {
  const c = loadConfig('web', validWebEnv)
  expect(c.metaMode).toBe('live')
  expect(c.defaultTimezone).toBe('Europe/Rome')
  expect(c.mediaRetentionDays).toBe(7)
  expect(c.metaGraphVersion).toBe('v25.0')
  expect(c.metaGraphVersionSunset).toBe('2028-07-29')
  expect(c.encryptionKey).toHaveLength(32)
})

test('reports every missing variable at once', () => {
  const err = catchConfigError(() => loadConfig('web', {}))
  expect(err.issues.map((i) => i.variable)).toEqual(
    expect.arrayContaining(['DATABASE_URL', 'APP_ENCRYPTION_KEY', 'PANEL_URL']),
  )
})

test('reads _FILE variants and trims trailing newline', () => {
  const c = loadConfig(
    'web',
    { ...validWebEnv, DATABASE_URL: undefined, DATABASE_URL_FILE: '/run/secrets/db' },
    () => 'postgres://u:p@h/app\n',
  )
  expect(c.databaseUrl).toBe('postgres://u:p@h/app')
})

test('rejects both VAR and VAR_FILE', () => {
  expect(issuesOf({ ...validWebEnv, DATABASE_URL_FILE: '/x' })).toContainEqual({
    variable: 'DATABASE_URL',
    problem: 'impostata sia direttamente sia come file',
  })
})

test('rejects encryption key that is not 32 bytes and never echoes it', () => {
  const err = catchConfigError(() =>
    loadConfig('web', { ...validWebEnv, APP_ENCRYPTION_KEY: 'c2hvcnQ=' }),
  )
  expect(err.issues).toContainEqual({
    variable: 'APP_ENCRYPTION_KEY',
    problem: 'deve essere di 32 byte in base64',
  })
  expect(err.message).not.toContain('c2hvcnQ=')
})

test('trims the newline an editor adds to the encryption key file', () => {
  const c = loadConfig(
    'web',
    { ...validWebEnv, APP_ENCRYPTION_KEY: undefined, APP_ENCRYPTION_KEY_FILE: '/k' },
    () => `${Buffer.alloc(32, 1).toString('base64')}\n`,
  )
  expect(c.encryptionKey).toHaveLength(32)
})

test('requires https panel url in production except localhost', () => {
  expect(
    issuesOf({ ...validWebEnv, NODE_ENV: 'production', PANEL_URL: 'http://pannello.example' }),
  ).toContainEqual(expect.objectContaining({ variable: 'PANEL_URL' }))
  expect(() =>
    loadConfig('web', {
      ...validWebEnv,
      NODE_ENV: 'production',
      PANEL_URL: 'http://localhost:3000',
    }),
  ).not.toThrow()
  expect(() =>
    loadConfig('web', {
      ...validWebEnv,
      NODE_ENV: 'production',
      PANEL_URL: 'http://app.feedway.localhost:3000',
    }),
  ).not.toThrow()
})

test('rejects unknown timezone', () => {
  expect(issuesOf({ ...validWebEnv, TZ_DEFAULT: 'Europe/Roma' })).toContainEqual(
    expect.objectContaining({ variable: 'TZ_DEFAULT' }),
  )
})

test('rejects media retention out of range', () => {
  expect(issuesOf({ ...validWebEnv, MEDIA_RETENTION_DAYS: '400' })).toContainEqual(
    expect.objectContaining({ variable: 'MEDIA_RETENTION_DAYS' }),
  )
})

test('media root defaults to the volume and must be an absolute path', () => {
  expect(loadConfig('web', validWebEnv).mediaRoot).toBe('/media')
  expect(loadConfig('web', { ...validWebEnv, MEDIA_ROOT: '/tmp/media' }).mediaRoot).toBe(
    '/tmp/media',
  )
  expect(issuesOf({ ...validWebEnv, MEDIA_ROOT: 'media' })).toContainEqual(
    expect.objectContaining({ variable: 'MEDIA_ROOT' }),
  )
})

test('the publishing calls at once: 20 by default, a whole number from 1 to 50 (plan 11 Task 7)', () => {
  expect(loadConfig('worker', validWebEnv).workerPublishConcurrency).toBe(20)
  const set = loadConfig('worker', { ...validWebEnv, WORKER_PUBLISH_CONCURRENCY: '8' })
  expect(set.workerPublishConcurrency).toBe(8)
  for (const bad of ['0', '51', 'tanti']) {
    const err = catchConfigError(() =>
      loadConfig('worker', { ...validWebEnv, WORKER_PUBLISH_CONCURRENCY: bad }),
    )
    expect(err.issues, bad).toContainEqual(
      expect.objectContaining({ variable: 'WORKER_PUBLISH_CONCURRENCY' }),
    )
  }
})

test('worker accepts a list of known queues and rejects unknown ones', () => {
  const ok = loadConfig('worker', { ...validWebEnv, WORKER_QUEUES: 'system.selftest' })
  expect(ok.workerQueues).toEqual(['system.selftest'])
  expect(loadConfig('worker', validWebEnv).workerQueues).toBe('all')
  const err = catchConfigError(() =>
    loadConfig('worker', { ...validWebEnv, WORKER_QUEUES: 'nope' }),
  )
  expect(err.issues).toContainEqual(expect.objectContaining({ variable: 'WORKER_QUEUES' }))
})

test('migrate role needs only migrator url', () => {
  const c = loadConfig('migrate', { DATABASE_MIGRATOR_URL: 'postgres://m:p@h/app' })
  expect(c.runtimeRole).toBe('app_runtime')
})

test('web needs a 32 byte better auth secret and never echoes it', () => {
  expect(issuesOf({ ...validWebEnv, BETTER_AUTH_SECRET: undefined })).toContainEqual(
    expect.objectContaining({ variable: 'BETTER_AUTH_SECRET' }),
  )
  const err = catchConfigError(() =>
    loadConfig('web', { ...validWebEnv, BETTER_AUTH_SECRET: 'c2hvcnQ=' }),
  )
  expect(err.issues).toContainEqual({
    variable: 'BETTER_AUTH_SECRET',
    problem: 'deve essere di 32 byte in base64',
  })
  expect(err.message).not.toContain('c2hvcnQ=')
})

test('without BETTER_AUTH_SECRETS the secret is the only version', () => {
  const c = loadConfig('web', validWebEnv)
  expect(c.betterAuth.secret).toBe(validWebEnv['BETTER_AUTH_SECRET'])
  expect(c.betterAuth.secrets).toEqual([{ version: 1, value: validWebEnv['BETTER_AUTH_SECRET'] }])
})

test('BETTER_AUTH_SECRETS lists versions, newest first, for rotation', () => {
  const newer = Buffer.alloc(32, 1).toString('base64')
  const older = Buffer.alloc(32, 2).toString('base64')
  const c = loadConfig(
    'web',
    {
      ...validWebEnv,
      BETTER_AUTH_SECRETS_FILE: '/run/secrets/better_auth_secrets',
    },
    () => `2:${newer},1:${older}\n`,
  )
  expect(c.betterAuth.secrets).toEqual([
    { version: 2, value: newer },
    { version: 1, value: older },
  ])
})

test.each(['senza-versione', '2:c2hvcnQ=', '1:x,1:y', '0:' + Buffer.alloc(32).toString('base64')])(
  'rejects BETTER_AUTH_SECRETS %s without echoing it',
  (value) => {
    const err = catchConfigError(() =>
      loadConfig('web', { ...validWebEnv, BETTER_AUTH_SECRETS: value }),
    )
    expect(err.issues).toContainEqual(expect.objectContaining({ variable: 'BETTER_AUTH_SECRETS' }))
    expect(err.message).not.toContain(value)
  },
)

test('the worker does not need the better auth secret', () => {
  expect(
    loadConfig('worker', { ...validWebEnv, BETTER_AUTH_SECRET: undefined }).betterAuth,
  ).toBeNull()
})

test('the first agency is called "La mia agenzia" unless named', () => {
  expect(loadConfig('web', validWebEnv).bootstrapOrganizationName).toBe('La mia agenzia')
  expect(
    loadConfig('web', { ...validWebEnv, BOOTSTRAP_ORGANIZATION_NAME: ' Agenzia Rossi ' })
      .bootstrapOrganizationName,
  ).toBe('Agenzia Rossi')
  expect(issuesOf({ ...validWebEnv, BOOTSTRAP_ORGANIZATION_NAME: 'x'.repeat(81) })).toContainEqual({
    variable: 'BOOTSTRAP_ORGANIZATION_NAME',
    problem: 'da 2 a 80 caratteri',
  })
})

test('test-only routes are off by default and allowed only with NODE_ENV=test', () => {
  expect(loadConfig('web', validWebEnv).testRoutes).toBe(false)
  expect(
    loadConfig('web', { ...validWebEnv, NODE_ENV: 'test', APP_TEST_ROUTES: '1' }).testRoutes,
  ).toBe(true)
  for (const NODE_ENV of ['production', 'development', undefined])
    expect(
      issuesOf({
        ...validWebEnv,
        NODE_ENV,
        PANEL_URL: 'https://pannello.example',
        APP_TEST_ROUTES: '1',
      }),
      String(NODE_ENV),
    ).toEqual([expect.objectContaining({ variable: 'APP_TEST_ROUTES' })])
  expect(issuesOf({ ...validWebEnv, NODE_ENV: 'test', APP_TEST_ROUTES: 'yes' })).toEqual([
    expect.objectContaining({ variable: 'APP_TEST_ROUTES' }),
  ])
})

test('takes the sunset of a known Graph API version from the table', () => {
  const c = loadConfig('web', { ...validWebEnv, META_GRAPH_VERSION: 'v24.0' })
  expect(c.metaGraphVersionSunset).toBe('2028-02-18')
})

test('requires the sunset for a Graph API version without a known date', () => {
  expect(issuesOf({ ...validWebEnv, META_GRAPH_VERSION: 'v99.0' })).toContainEqual({
    variable: 'META_GRAPH_VERSION_SUNSET',
    problem: 'obbligatoria per una versione senza data di ritiro nota',
  })
  const c = loadConfig('web', {
    ...validWebEnv,
    META_GRAPH_VERSION: 'v99.0',
    META_GRAPH_VERSION_SUNSET: '2029-01-31',
  })
  expect(c.metaGraphVersionSunset).toBe('2029-01-31')
})

test('an explicit sunset wins over the table, also for a known version', () => {
  const c = loadConfig('web', { ...validWebEnv, META_GRAPH_VERSION_SUNSET: '2028-01-01' })
  expect(c.metaGraphVersionSunset).toBe('2028-01-01')
})

test('rejects a sunset that is not a calendar date', () => {
  expect(issuesOf({ ...validWebEnv, META_GRAPH_VERSION_SUNSET: '2028-02-30' })).toContainEqual({
    variable: 'META_GRAPH_VERSION_SUNSET',
    problem: 'deve essere una data AAAA-MM-GG',
  })
})

test('META_RECORD_DIR reaches web and worker, and empty means off', () => {
  const live = { ...validWebEnv, META_MODE: 'live' }
  for (const role of ['web', 'worker'] as const) {
    expect(loadConfig(role, { ...live, META_RECORD_DIR: '/media/meta-record' }).metaRecordDir).toBe(
      '/media/meta-record',
    )
    // the compose file passes an empty value when the line is not in .env
    expect(loadConfig(role, { ...live, META_RECORD_DIR: '' }).metaRecordDir).toBeNull()
    expect(loadConfig(role, live).metaRecordDir).toBeNull()
  }
})

test('with META_MODE=mock the fake Graph API is on 127.0.0.1:4010 unless told otherwise', () => {
  expect(loadConfig('web', { ...validWebEnv, META_MODE: 'mock' }).metaMockUrl).toBe(
    'http://127.0.0.1:4010',
  )
  expect(
    loadConfig('web', { ...validWebEnv, META_MODE: 'mock', META_MOCK_URL: 'http://127.0.0.1:4999' })
      .metaMockUrl,
  ).toBe('http://127.0.0.1:4999')
  // never used outside mock: no address of a fake reaches the real client
  expect(
    loadConfig('web', { ...validWebEnv, META_MODE: 'live', META_MOCK_URL: 'http://127.0.0.1:4999' })
      .metaMockUrl,
  ).toBeNull()
  expect(
    issuesOf({ ...validWebEnv, META_MODE: 'mock', META_MOCK_URL: 'non-un-indirizzo' }),
  ).toContainEqual({ variable: 'META_MOCK_URL', problem: 'deve essere un indirizzo valido' })
})

test('the Bot API is api.telegram.org unless told otherwise (the fake one in tests)', () => {
  expect(loadConfig('worker', validWebEnv).telegramApiUrl.toString()).toBe(
    'https://api.telegram.org/',
  )
  expect(
    loadConfig('worker', { ...validWebEnv, TELEGRAM_API_URL: 'http://127.0.0.1:4020' })
      .telegramApiUrl.origin,
  ).toBe('http://127.0.0.1:4020')
  expect(issuesOf({ ...validWebEnv, TELEGRAM_API_URL: 'no' })).toContainEqual({
    variable: 'TELEGRAM_API_URL',
    problem: 'deve essere un indirizzo valido',
  })
})

test('media limits default to the values of the plan (spec §9.2)', () => {
  const c = loadConfig('web', validWebEnv)
  expect(c.media).toEqual({
    uploadDir: '/media/uploads',
    maxVideoBytes: 300_000_000,
    maxImageBytes: 50_000_000,
    maxImagePixels: 50_000_000,
    maxVideoSeconds: 900,
    maxVideoPixels: 4096 * 4096,
    workspaceMaxBytes: null,
    conversionsPerOrg: 1,
  })
})

test('media limits can be set and are checked', () => {
  const c = loadConfig('web', {
    ...validWebEnv,
    MEDIA_UPLOAD_DIR: '/srv/pezzi',
    MEDIA_MAX_VIDEO_BYTES: '100000000',
    MEDIA_WORKSPACE_MAX_BYTES: '5000000000',
  })
  expect(c.media.uploadDir).toBe('/srv/pezzi')
  expect(c.media.maxVideoBytes).toBe(100_000_000)
  expect(c.media.workspaceMaxBytes).toBe(5_000_000_000)
  expect(issuesOf({ ...validWebEnv, MEDIA_UPLOAD_DIR: 'pezzi' })).toContainEqual(
    expect.objectContaining({ variable: 'MEDIA_UPLOAD_DIR' }),
  )
  for (const variable of [
    'MEDIA_MAX_IMAGE_PIXELS',
    'MEDIA_WORKSPACE_MAX_BYTES',
    'MEDIA_CONVERSIONS_PER_ORG',
  ])
    expect(issuesOf({ ...validWebEnv, [variable]: '0' })).toContainEqual(
      expect.objectContaining({ variable }),
    )
})

test('without PUBLIC_URL the public host is off', () => {
  const c = loadConfig('web', validWebEnv)
  expect(c.publicUrl).toBeNull()
  expect(c.publicHost).toBeNull()
})

test('the public host comes from PUBLIC_URL', () => {
  const c = loadConfig('web', { ...validWebEnv, PUBLIC_URL: 'https://Pub.Example.it/' })
  expect(c.publicHost).toBe('pub.example.it')
})

test('the public entry listens on its own port, 3001 unless PUBLIC_PORT says otherwise', () => {
  expect(loadConfig('web', validWebEnv).publicPort).toBe(3001)
  expect(loadConfig('web', { ...validWebEnv, PUBLIC_PORT: '4001' }).publicPort).toBe(4001)
  for (const port of ['0', '70000', 'tremila'])
    expect(issuesOf({ ...validWebEnv, PUBLIC_PORT: port })).toContainEqual(
      expect.objectContaining({ variable: 'PUBLIC_PORT' }),
    )
})

// cookies ignore the port: a public host on the panel's name would receive the panel's cookies
test.each(['http://localhost:3000', 'http://LOCALHOST:3001'])(
  'rejects a PUBLIC_URL on the same host as PANEL_URL (%s)',
  (publicUrl) => {
    expect(issuesOf({ ...validWebEnv, PUBLIC_URL: publicUrl })).toContainEqual({
      variable: 'PUBLIC_URL',
      problem: 'deve avere un host diverso da PANEL_URL',
    })
  },
)

test('storage stays on disk unless told otherwise', () => {
  expect(loadConfig('web', validWebEnv).storage).toEqual({ driver: 'disk' })
})

const s3Env = {
  ...validWebEnv,
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'http://garage:3900',
  S3_BUCKET: 'feedway',
  S3_ACCESS_KEY_ID: 'GKtest',
  S3_SECRET_ACCESS_KEY: 'segreto-di-prova',
}

test('s3 storage reads its settings, secrets also from files', () => {
  const c = loadConfig(
    'worker',
    { ...s3Env, S3_SECRET_ACCESS_KEY: undefined, S3_SECRET_ACCESS_KEY_FILE: '/run/secrets/s3' },
    () => 'dal-file\n',
  )
  expect(c.storage).toEqual({
    driver: 's3',
    endpoint: 'http://garage:3900',
    bucket: 'feedway',
    region: 'auto',
    credentials: { accessKeyId: 'GKtest', secretAccessKey: 'dal-file' },
    forcePathStyle: true,
  })
  const r2 = loadConfig('web', { ...s3Env, S3_REGION: 'eu', S3_FORCE_PATH_STYLE: '0' })
  expect(r2.storage).toMatchObject({ region: 'eu', forcePathStyle: false })
})

test('s3 storage without bucket or keys is rejected, and the secret is never echoed', () => {
  const err = catchConfigError(() =>
    loadConfig('web', { ...s3Env, S3_BUCKET: undefined, S3_ACCESS_KEY_ID: '' }),
  )
  expect(err.issues).toEqual(
    expect.arrayContaining([
      { variable: 'S3_BUCKET', problem: 'obbligatoria con STORAGE_DRIVER=s3' },
      { variable: 'S3_ACCESS_KEY_ID', problem: 'obbligatoria con STORAGE_DRIVER=s3' },
    ]),
  )
  expect(err.message).not.toContain('segreto-di-prova')
  expect(issuesOf({ ...validWebEnv, STORAGE_DRIVER: 'ftp' })).toContainEqual(
    expect.objectContaining({ variable: 'STORAGE_DRIVER' }),
  )
})

test('an invalid PUBLIC_URL is a config error, not a crash', () => {
  expect(issuesOf({ ...validWebEnv, PUBLIC_URL: 'non-un-indirizzo' })).toContainEqual(
    expect.objectContaining({ variable: 'PUBLIC_URL' }),
  )
})

test('media limits that are not numbers get our own message', () => {
  expect(issuesOf({ ...validWebEnv, MEDIA_MAX_VIDEO_BYTES: 'tanti' })).toContainEqual({
    variable: 'MEDIA_MAX_VIDEO_BYTES',
    problem: 'deve essere un intero',
  })
})

test('the upload dir follows MEDIA_ROOT and stays outside the storage keys', () => {
  expect(loadConfig('web', { ...validWebEnv, MEDIA_ROOT: '/srv/media' }).media.uploadDir).toBe(
    '/srv/media/uploads',
  )
  for (const dir of ['/media/org', '/media/users/pezzi', '/media'])
    expect(issuesOf({ ...validWebEnv, MEDIA_UPLOAD_DIR: dir })).toContainEqual({
      variable: 'MEDIA_UPLOAD_DIR',
      problem: 'deve stare fuori da MEDIA_ROOT/org e MEDIA_ROOT/users',
    })
})

test('s3 secret missing alone, blank keys and a non-http endpoint are rejected', () => {
  expect(issuesOf({ ...s3Env, S3_SECRET_ACCESS_KEY: undefined })).toEqual([
    { variable: 'S3_SECRET_ACCESS_KEY', problem: 'obbligatoria con STORAGE_DRIVER=s3' },
  ])
  const err = catchConfigError(() =>
    loadConfig('web', { ...s3Env, S3_ACCESS_KEY_ID: '   ', S3_ENDPOINT: 'ftp://utente@host' }),
  )
  expect(err.issues.map((i) => i.variable).sort()).toEqual(['S3_ACCESS_KEY_ID', 'S3_ENDPOINT'])
  expect(err.message).not.toContain('segreto-di-prova')
})

test('the MCP server listens on 3100 unless MCP_PORT says otherwise, and holds no auth secret', () => {
  const env = { ...validWebEnv, PUBLIC_URL: 'https://pubblico.example.it' }
  expect(loadConfig('mcp', env).mcpPort).toBe(3100)
  expect(loadConfig('mcp', env).betterAuth).not.toBeNull()
  expect(loadConfig('mcp', { ...env, BETTER_AUTH_SECRET: undefined }).betterAuth).toBeNull()
  expect(loadConfig('mcp', { ...env, MCP_PORT: '4100' }).mcpPort).toBe(4100)
  expect(
    catchConfigError(() => loadConfig('mcp', { ...env, MCP_PORT: 'zero' })).issues,
  ).toContainEqual(expect.objectContaining({ variable: 'MCP_PORT' }))
})

// D-35: APP_ENCRYPTION_KEYS and the placeholders of the optional secret files (plan 11 Task 8)
const KEY_ONE = Buffer.alloc(32, 7).toString('base64')
const KEY_TWO = Buffer.alloc(32, 3).toString('base64')

test('without APP_ENCRYPTION_KEYS the key is version 1', () => {
  const c = loadConfig('web', validWebEnv)
  expect(c.encryptionKeys).toEqual([{ version: 1, key: Buffer.from(KEY_ONE, 'base64') }])
})

test('APP_ENCRYPTION_KEYS lists every version, newest first', () => {
  const c = loadConfig(
    'worker',
    { ...validWebEnv, APP_ENCRYPTION_KEYS_FILE: '/run/secrets/app_encryption_keys' },
    () => `1:${KEY_ONE},2:${KEY_TWO}\n`,
  )
  expect(c.encryptionKeys.map((k) => k.version)).toEqual([2, 1])
  expect(c.encryptionKeys[0]?.key).toEqual(Buffer.from(KEY_TWO, 'base64'))
  expect(c.encryptionKey).toEqual(Buffer.from(KEY_TWO, 'base64'))
})

test('APP_ENCRYPTION_KEY must be one of APP_ENCRYPTION_KEYS', () => {
  const other = Buffer.alloc(32, 5).toString('base64')
  const issues = issuesOf({ ...validWebEnv, APP_ENCRYPTION_KEYS: `2:${KEY_TWO},1:${other}` })
  expect(issues).toContainEqual(expect.objectContaining({ variable: 'APP_ENCRYPTION_KEY' }))
})

test.each(['senza-versione', `2:${KEY_TWO},2:${KEY_ONE}`, '1:c2hvcnQ='])(
  'rejects APP_ENCRYPTION_KEYS %s without echoing it',
  (value) => {
    const err = catchConfigError(() =>
      loadConfig('web', { ...validWebEnv, APP_ENCRYPTION_KEYS: value }),
    )
    expect(err.issues).toContainEqual(expect.objectContaining({ variable: 'APP_ENCRYPTION_KEYS' }))
    expect(err.message).not.toContain(value)
  },
)

test.each(['APP_ENCRYPTION_KEYS', 'BETTER_AUTH_SECRETS'])(
  'a %s file with only comments is not set (the placeholder of update.sh)',
  (name) => {
    const c = loadConfig(
      'web',
      { ...validWebEnv, [`${name}_FILE`]: '/run/secrets/x' },
      () => '# vuoto: vedi docs/runbooks/rotazione-segreti.md\n\n',
    )
    expect(c.encryptionKeys).toHaveLength(1)
    expect(c.betterAuth.secrets).toHaveLength(1)
  },
)

test('comment lines around the versions are ignored', () => {
  const c = loadConfig(
    'web',
    { ...validWebEnv, APP_ENCRYPTION_KEYS_FILE: '/run/secrets/app_encryption_keys' },
    () => `# rotazione del 2/12\n2:${KEY_TWO},1:${KEY_ONE}\n`,
  )
  expect(c.encryptionKeys.map((k) => k.version)).toEqual([2, 1])
})

// security review 1.0, 11.1: the MCP server is on the internet and never opens a sealed value
test('the MCP server starts without the encryption key; the web and the worker do not', () => {
  const env = {
    ...validWebEnv,
    PUBLIC_URL: 'https://pubblico.example.it',
    APP_ENCRYPTION_KEY: undefined,
  }
  const mcp = loadConfig('mcp', env)
  expect(mcp.encryptionKey).toBeNull()
  expect(mcp.encryptionKeys).toEqual([])
  for (const role of ['web', 'worker'] as const)
    expect(catchConfigError(() => loadConfig(role, env)).issues).toContainEqual({
      variable: 'APP_ENCRYPTION_KEY',
      problem: 'obbligatoria',
    })
})

// The domain (plan 12 Task 8, ADR 029): pages and panel through the Cloudflare tunnel, the files
// for Meta on Funnel (MEDIA_URL), Cloudflare Access in front of the panel.
const domainEnv = {
  ...validWebEnv,
  PANEL_URL: 'https://app.esempio.it',
  PUBLIC_URL: 'https://pub.esempio.it',
  MEDIA_URL: 'https://feedway-media.tailnet.ts.net',
  PANEL_SERVICE_URL: 'https://feedway.tailnet.ts.net',
}
const AUD = 'a'.repeat(64)

test('without a domain the files are on PUBLIC_URL and nothing comes through the tunnel', () => {
  const c = loadConfig('web', { ...validWebEnv, PUBLIC_URL: 'https://pubblico.example.it' })
  expect(c.mediaUrl?.origin).toBe('https://pubblico.example.it')
  expect(c.tunnel).toBe(false)
  expect(c.panelAccess).toBeNull()
  expect(c.panelServiceUrl).toBeNull()
  expect(loadConfig('web', validWebEnv).mediaUrl).toBeNull()
})

test('with MEDIA_URL on another host the pages come through the tunnel', () => {
  const c = loadConfig('web', domainEnv)
  expect(c.mediaUrl?.origin).toBe('https://feedway-media.tailnet.ts.net')
  expect(c.publicUrl?.origin).toBe('https://pub.esempio.it')
  expect(c.panelServiceUrl?.origin).toBe('https://feedway.tailnet.ts.net')
  expect(c.tunnel).toBe(true)
  // MEDIA_URL the same as PUBLIC_URL is the setup without a domain
  const sameOrigin = {
    ...domainEnv,
    MEDIA_URL: 'https://pub.esempio.it/',
    PANEL_SERVICE_URL: undefined,
  }
  expect(loadConfig('web', sameOrigin).tunnel).toBe(false)
})

test('the tunnel ports are 3002, 3003 and 3101 unless set', () => {
  const c = loadConfig('web', domainEnv)
  expect([c.panelTunnelPort, c.publicTunnelPort, c.mcpTunnelPort]).toEqual([3002, 3003, 3101])
  const other = loadConfig('web', {
    ...domainEnv,
    PANEL_TUNNEL_PORT: '4002',
    PUBLIC_TUNNEL_PORT: '4003',
    MCP_TUNNEL_PORT: '4101',
  })
  expect([other.panelTunnelPort, other.publicTunnelPort, other.mcpTunnelPort]).toEqual([
    4002, 4003, 4101,
  ])
  expect(issuesOf({ ...domainEnv, PANEL_TUNNEL_PORT: '0' })).toContainEqual(
    expect.objectContaining({ variable: 'PANEL_TUNNEL_PORT' }),
  )
})

test('MEDIA_URL needs PUBLIC_URL and a host other than the panel', () => {
  expect(
    issuesOf({ ...validWebEnv, MEDIA_URL: 'https://feedway-media.tailnet.ts.net' }),
  ).toContainEqual({ variable: 'MEDIA_URL', problem: 'serve anche PUBLIC_URL' })
  expect(issuesOf({ ...domainEnv, MEDIA_URL: 'https://app.esempio.it' })).toContainEqual({
    variable: 'MEDIA_URL',
    problem: 'deve avere un host diverso da PANEL_URL',
  })
})

test('the service door must not share a host with the public pages or the files', () => {
  for (const url of ['https://pub.esempio.it', 'https://feedway-media.tailnet.ts.net'])
    expect(issuesOf({ ...domainEnv, PANEL_SERVICE_URL: url })).toContainEqual({
      variable: 'PANEL_SERVICE_URL',
      problem: 'deve avere un host diverso da PUBLIC_URL e MEDIA_URL',
    })
  expect(
    issuesOf({ ...domainEnv, NODE_ENV: 'production', PANEL_SERVICE_URL: 'http://x.ts.net' }),
  ).toContainEqual({
    variable: 'PANEL_SERVICE_URL',
    problem: 'in produzione deve usare https (tranne localhost)',
  })
})

test('Cloudflare Access reads the team and the application tag', () => {
  for (const team of [
    'agenzia',
    'Agenzia.cloudflareaccess.com',
    'https://agenzia.cloudflareaccess.com/',
  ])
    expect(
      loadConfig('web', { ...domainEnv, PANEL_ACCESS_TEAM: team, PANEL_ACCESS_AUD: AUD })
        .panelAccess,
    ).toEqual({ issuer: 'https://agenzia.cloudflareaccess.com', audience: AUD })
})

test('Cloudflare Access needs both values, well formed', () => {
  expect(issuesOf({ ...domainEnv, PANEL_ACCESS_TEAM: 'agenzia' })).toContainEqual({
    variable: 'PANEL_ACCESS_AUD',
    problem: 'serve insieme a PANEL_ACCESS_TEAM',
  })
  expect(issuesOf({ ...domainEnv, PANEL_ACCESS_AUD: AUD })).toContainEqual({
    variable: 'PANEL_ACCESS_TEAM',
    problem: 'serve insieme a PANEL_ACCESS_AUD',
  })
  expect(
    issuesOf({ ...domainEnv, PANEL_ACCESS_TEAM: 'a/b', PANEL_ACCESS_AUD: 'corto' }).map(
      (i) => i.variable,
    ),
  ).toEqual(expect.arrayContaining(['PANEL_ACCESS_TEAM', 'PANEL_ACCESS_AUD']))
})

test('in production the panel never comes through the tunnel without Cloudflare Access', () => {
  expect(issuesOf({ ...domainEnv, NODE_ENV: 'production' })).toContainEqual({
    variable: 'PANEL_ACCESS_TEAM',
    problem: 'serve con il dominio (MEDIA_URL diverso da PUBLIC_URL), insieme a PANEL_ACCESS_AUD',
  })
  expect(
    loadConfig('web', {
      ...domainEnv,
      NODE_ENV: 'production',
      PANEL_ACCESS_TEAM: 'agenzia',
      PANEL_ACCESS_AUD: AUD,
    }).panelAccess,
  ).not.toBeNull()
})

test('the service door exists only with the domain', () => {
  expect(issuesOf({ ...domainEnv, MEDIA_URL: undefined })).toContainEqual({
    variable: 'PANEL_SERVICE_URL',
    problem: 'serve solo con il dominio (MEDIA_URL diverso da PUBLIC_URL)',
  })
})

test('only the tests may serve the keys of Access themselves', () => {
  const local = { ...domainEnv, PANEL_ACCESS_TEAM: 'http://127.0.0.1:4555', PANEL_ACCESS_AUD: AUD }
  expect(loadConfig('web', { ...local, NODE_ENV: 'test' }).panelAccess).toEqual({
    issuer: 'http://127.0.0.1:4555',
    audience: AUD,
  })
  for (const NODE_ENV of ['development', 'production'])
    expect(issuesOf({ ...local, NODE_ENV })).toContainEqual(
      expect.objectContaining({ variable: 'PANEL_ACCESS_TEAM' }),
    )
  expect(
    issuesOf({ ...domainEnv, PANEL_ACCESS_TEAM: 'http://evil.example', PANEL_ACCESS_AUD: AUD }),
  ).toContainEqual(expect.objectContaining({ variable: 'PANEL_ACCESS_TEAM' }))
})
