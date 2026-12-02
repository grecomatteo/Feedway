import { hkdfSync, randomBytes } from 'node:crypto'
import type { Clock, KeyRing, KeyTx, OrganizationKeyRecord } from '@app/application'
import { createSecretBox, sealedKeyVersion } from './secret-box.js'

const DEFAULT_CACHE_TTL_MS = 10 * 60_000

/** A version of APP_ENCRYPTION_KEY (D-35). */
export interface PlatformKeyVersion {
  version: number
  key: Buffer
}

/**
 * APP_ENCRYPTION_KEY alone (version 1), or every version of APP_ENCRYPTION_KEYS: the highest
 * seals, all of them open.
 */
export type PlatformKeys = Buffer | readonly PlatformKeyVersion[]

/** The versions, newest first. */
export function platformKeyVersions(keys: PlatformKeys): PlatformKeyVersion[] {
  const list = Buffer.isBuffer(keys) ? [{ version: 1, key: keys }] : [...keys]
  if (list.length === 0) throw new Error('no platform key')
  return list.sort((a, b) => b.version - a.version)
}

export interface KeyRingOptions {
  /** APP_ENCRYPTION_KEY (32 bytes), or the versions of APP_ENCRYPTION_KEYS */
  platformKey: PlatformKeys
  clock: Clock
  /** How long a decrypted organization key stays in memory (at most 10 minutes). */
  cacheTtlMs?: number
}

const aadFor = (organizationId: string, version: number) =>
  `organization_keys:${organizationId}:${String(version)}`

/**
 * Envelope encryption: each organization has a random 32-byte data key per version, stored
 * sealed with the platform key. Secrets of the organization are sealed with its data key.
 */
export function createKeyRing(opts: KeyRingOptions): KeyRing {
  // Derived rather than used directly: APP_ENCRYPTION_KEY also feeds the signed-token keys.
  const versions = platformKeyVersions(opts.platformKey)
  const activeVersion = versions[0]?.version ?? 0
  const platform = createSecretBox(
    new Map(
      versions.map((v) => [
        v.version,
        Buffer.from(hkdfSync('sha256', v.key, Buffer.alloc(0), 'feedway:platform-secret-box', 32)),
      ]),
    ),
    activeVersion,
  )
  const ttl = Math.min(opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS, DEFAULT_CACHE_TTL_MS)
  const cache = new Map<string, { key: Buffer; expiresAt: number }>()

  function evictExpired(now: number) {
    for (const [id, entry] of cache) if (entry.expiresAt <= now) cache.delete(id)
  }

  // Each SecretBox gets its own copy of the key: an entry leaving the cache must never change a
  // box that is still in use. (Zeroing would be best effort anyway: the decoded key string stays
  // in the JS heap.)
  function dataKey(organizationId: string, record: OrganizationKeyRecord, now: number): Buffer {
    const id = `${organizationId}:${String(record.version)}`
    const cached = cache.get(id)
    if (cached && cached.expiresAt > now) return Buffer.from(cached.key)
    const key = Buffer.from(
      platform.open(record.keyEnc, aadFor(organizationId, record.version)),
      'base64',
    )
    cache.set(id, { key, expiresAt: now + ttl })
    // drops the entry after the TTL even if no other call comes (the process may stay idle)
    setTimeout(() => {
      if (cache.get(id)?.key === key) cache.delete(id)
    }, ttl).unref()
    return Buffer.from(key)
  }

  async function seal(tx: KeyTx, organizationId: string, version: number) {
    const key = randomBytes(32)
    await tx.organizationKeys.insert(
      organizationId,
      version,
      platform.seal(key.toString('base64'), aadFor(organizationId, version)),
    )
    key.fill(0)
  }

  return {
    platform: () => platform,
    platformVersion: () => activeVersion,

    async forOrganization(tx, organizationId) {
      const records = await tx.organizationKeys.list(organizationId)
      if (records.length === 0) throw new Error('organization has no data key')
      const now = opts.clock.now().getTime()
      evictExpired(now)
      const keys = new Map(records.map((r) => [r.version, dataKey(organizationId, r, now)]))
      const active = records.filter((r) => r.retiredAt === null).at(-1) ?? records.at(-1)
      return createSecretBox(keys, active?.version ?? 0)
    },

    async createOrganizationKey(tx, organizationId) {
      const records = await tx.organizationKeys.list(organizationId)
      if (records.length > 0) throw new Error('organization already has a data key')
      await seal(tx, organizationId, 1)
    },

    async resealOrganizationKeys(tx, organizationId) {
      let written = 0
      let unreadable = 0
      for (const record of await tx.organizationKeys.list(organizationId)) {
        const aad = aadFor(organizationId, record.version)
        let resealed: string
        try {
          if (sealedKeyVersion(record.keyEnc) === activeVersion) continue
          resealed = platform.seal(platform.open(record.keyEnc, aad), aad)
        } catch {
          unreadable += 1
          continue
        }
        if (
          await tx.organizationKeys.replaceSealed(
            organizationId,
            record.version,
            record.keyEnc,
            resealed,
          )
        )
          written += 1
      }
      return { resealed: written, unreadable }
    },

    async rotateOrganizationKey(tx, organizationId) {
      const records = await tx.organizationKeys.list(organizationId)
      const latest = records.at(-1)
      if (!latest) throw new Error('organization has no data key')
      await seal(tx, organizationId, latest.version + 1)
      const at = opts.clock.now()
      for (const r of records) {
        if (r.retiredAt === null) await tx.organizationKeys.retire(organizationId, r.version, at)
      }
    },
  }
}
