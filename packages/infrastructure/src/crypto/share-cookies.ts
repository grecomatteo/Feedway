import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { ShareCookies } from '@app/application'
import { platformKeyVersions, type PlatformKeys } from './key-ring.js'

const INFO = 'feedway:share-cookie'
const COOKIE = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/

/**
 * `<expiry ms>.<HMAC-SHA-256>` in base64url, the MAC over the link, the version of its password
 * and the expiry, with a key of its own derived from APP_ENCRYPTION_KEY with HKDF (plan 10 P3).
 * The newest version of the key signs; every version verifies (D-35).
 */
export function createShareCookies(masterKeys: PlatformKeys): ShareCookies {
  const keys = platformKeyVersions(masterKeys).map(({ key }) =>
    Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), INFO, 32)),
  )
  const [newest] = keys
  if (!newest) throw new Error('no platform key')
  const mac = (key: Buffer, linkId: string, version: number, expiry: string) =>
    createHmac('sha256', key)
      .update(`${linkId}:${String(version)}:${expiry}`)
      .digest()
  return {
    sign({ linkId, version, expiresAt }) {
      const expiry = String(expiresAt.getTime())
      return `${expiry}.${mac(newest, linkId, version, expiry).toString('base64url')}`
    },
    verify(cookie, { linkId, version }, now) {
      const match = COOKIE.exec(cookie)
      if (!match) return false
      const [, expiry = '', signature = ''] = match
      const given = Buffer.from(signature, 'base64url')
      // canonical encoding only, so a cookie has exactly one valid form
      if (given.toString('base64url') !== signature) return false
      const signed = keys.some((key) => {
        const expected = mac(key, linkId, version, expiry)
        return given.length === expected.length && timingSafeEqual(given, expected)
      })
      if (!signed) return false
      return Number(expiry) > now.getTime()
    },
  }
}
