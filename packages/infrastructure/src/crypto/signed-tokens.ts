import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { SignedTokens } from '@app/application'
import { platformKeyVersions, type PlatformKeys } from './key-ring.js'

const derive = (masterKey: Buffer, info: string) =>
  Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), `feedway:${info}`, 32))

interface Payload {
  u: string
  e: number
  /** Issue time; absent on tokens signed before it was added. */
  i?: number
}

const isPayload = (v: unknown): v is Payload =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as Payload).u === 'string' &&
  typeof (v as Payload).e === 'number' &&
  ((v as Payload).i === undefined ||
    (Number.isSafeInteger((v as Payload).i) && ((v as Payload).i ?? -1) >= 0))

/**
 * HMAC-SHA-256 tokens: `<payload>.<mac>` in base64url. Each purpose and the device hash use
 * their own key derived from APP_ENCRYPTION_KEY with HKDF, so no key is reused. With more than
 * one version (D-35) the newest signs and hashes, and every version still verifies: a link sent
 * before a rotation keeps working, a known device stays known.
 */
export function createSignedTokens(masterKeys: PlatformKeys): SignedTokens {
  const versions = platformKeyVersions(masterKeys).map(({ key }) => ({
    security_lock: derive(key, 'signed:security_lock'),
    device: derive(key, 'device-hash'),
    address: derive(key, 'address-hash'),
  }))
  const [newest] = versions
  if (!newest) throw new Error('no platform key')
  const mac = (key: Buffer, payload: string) => createHmac('sha256', key).update(payload).digest()
  // length prefix: different (userId, deviceId) pairs can never produce the same input
  const deviceHashWith = (key: Buffer, userId: string, deviceId: string) =>
    createHmac('sha256', key)
      .update(`${String(userId.length)}:${userId}${deviceId}`)
      .digest()

  return {
    sign(purpose, { userId, issuedAt, expiresAt }) {
      const body: Payload = { u: userId, e: expiresAt.getTime(), i: issuedAt.getTime() }
      const payload = Buffer.from(JSON.stringify(body)).toString('base64url')
      return `${payload}.${mac(newest[purpose], payload).toString('base64url')}`
    },
    verify(purpose, token, now) {
      const [payload, signature, ...rest] = token.split('.')
      if (!payload || !signature || rest.length > 0) return null
      const given = Buffer.from(signature, 'base64url')
      // canonical encoding only, so a token has exactly one valid form
      if (given.toString('base64url') !== signature) return null
      const signedBy = versions.some((v) => {
        const expected = mac(v[purpose], payload)
        return given.length === expected.length && timingSafeEqual(given, expected)
      })
      if (!signedBy) return null
      let body: unknown
      try {
        body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      } catch {
        return null
      }
      if (!isPayload(body) || body.e <= now.getTime()) return null
      return { userId: body.u, issuedAt: body.i === undefined ? null : new Date(body.i) }
    },
    deviceHash(userId, deviceId) {
      return deviceHashWith(newest.device, userId, deviceId)
    },
    olderDeviceHashes(userId, deviceId) {
      return versions.slice(1).map((v) => deviceHashWith(v.device, userId, deviceId))
    },
    addressHash(email) {
      // the counters it names last a day at most: after a rotation they simply start again
      return createHmac('sha256', newest.address).update(email).digest()
    },
  }
}
