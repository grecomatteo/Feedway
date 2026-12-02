import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createRuntime } from './runtime.js'
import type { RuntimeRole } from './runtime.js'
import { seed, startTestDatabase } from './testing/index.js'
import type { TestDatabase } from './testing/index.js'

let tdb: TestDatabase
let orgA: string, ownerA: string

beforeAll(async () => {
  tdb = await startTestDatabase()
  await seed(tdb.runtimeUrl, async (s) => {
    orgA = await s.organization()
    ownerA = await s.user()
    await s.member(orgA, ownerA, 'owner')
  })
})
afterAll(async () => {
  await tdb.stop()
})

test.each<RuntimeRole>(['web', 'worker'])('the %s runtime wires every service', async (role) => {
  const mediaRoot = await mkdtemp(join(tmpdir(), 'feedway-runtime-'))
  const runtime = await createRuntime(
    {
      nodeEnv: 'production',
      databaseUrl: tdb.runtimeUrl,
      encryptionKey: randomBytes(32),
      logLevel: 'error',
      mediaRoot,
    },
    role,
  )
  try {
    const member = await runtime.uow.run({ organizationId: orgA, userId: ownerA }, (tx) =>
      tx.orgMembers.find(orgA, ownerA),
    )
    expect(member?.role).toBe('owner')
    expect((await runtime.rateLimiter.hit(`runtime:${role}`, 1, 60_000)).allowed).toBe(true)
    const box = runtime.keyRing.platform()
    expect(box.open(box.seal('segreto', 'aad'), 'aad')).toBe('segreto')
    await expect(runtime.queue.ping()).resolves.toBeUndefined()
    expect(runtime.ids.newId()).toMatch(/^[0-9a-f-]{36}$/)
    const key = `users/${ownerA}/note.txt`
    await runtime.storage.put(key, Buffer.from('ciao'), { contentType: 'text/plain' })
    expect((await runtime.storage.get(key))?.size).toBe(4)
    const issued = new Date()
    const token = runtime.signedTokens.sign('security_lock', {
      userId: ownerA,
      issuedAt: issued,
      expiresAt: new Date(Date.now() + 60_000),
    })
    expect(runtime.signedTokens.verify('security_lock', token, new Date())).toEqual({
      userId: ownerA,
      issuedAt: issued,
    })
    // outside tests emails leave by the platform's SMTP, once the administrator has set it
    expect(await runtime.mailer.isConfigured()).toBe(false)
    expect(
      await runtime.uow.runAsSystem('test', (tx) => runtime.integrations.getPlatform(tx, 'smtp')),
    ).toBeNull()
  } finally {
    await rm(mediaRoot, { recursive: true, force: true })
    await runtime.queue.stop({ graceful: false, timeoutMs: 1000 })
    await runtime.close()
  }
})

test('a runtime that cannot reach the database fails at start-up', async () => {
  await expect(
    createRuntime(
      {
        nodeEnv: 'production',
        databaseUrl: 'postgres://nobody:wrong@127.0.0.1:1/none',
        encryptionKey: randomBytes(32),
        logLevel: 'error',
      },
      'web',
    ),
  ).rejects.toThrow()
})

// security review 1.0, 11.1: the MCP server is on the internet and gets no encryption key
test('the MCP runtime starts without the encryption key, and nothing keyed works in it', async () => {
  const mediaRoot = await mkdtemp(join(tmpdir(), 'feedway-runtime-'))
  const runtime = await createRuntime(
    {
      nodeEnv: 'production',
      databaseUrl: tdb.runtimeUrl,
      encryptionKey: null,
      encryptionKeys: [],
      logLevel: 'error',
      mediaRoot,
    },
    'mcp',
  )
  try {
    const member = await runtime.uow.run({ organizationId: orgA, userId: ownerA }, (tx) =>
      tx.orgMembers.find(orgA, ownerA),
    )
    expect(member?.role).toBe('owner')
    await expect(runtime.queue.ping()).resolves.toBeUndefined()
    expect(() => runtime.keyRing.platform()).toThrow('holds no encryption key')
    expect(() => runtime.signedTokens.sign('security_lock', {} as never)).toThrow(
      'holds no encryption key',
    )
  } finally {
    await rm(mediaRoot, { recursive: true, force: true })
    await runtime.queue.stop({ graceful: false, timeoutMs: 1000 })
    await runtime.close()
  }
})
