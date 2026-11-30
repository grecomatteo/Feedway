import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { ShareCookies } from '@app/application'

const INFO = 'feedway:share-cookie'
const COOKIE = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/

/**
 * `<expiry ms>.<HMAC-SHA-256>` in base64url, the MAC over the link, the version of its password
 * and the expiry, with a key of its own derived from APP_ENCRYPTION_KEY with HKDF (plan 10 P3).
 */
export function createShareCookies(masterKey: Buffer): ShareCookies {
  const key = Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), INFO, 32))
  const mac = (linkId: string, version: number, expiry: string) =>
    createHmac('sha256', key)
      .update(`${linkId}:${String(version)}:${expiry}`)
      .digest()
  return {
    sign({ linkId, passwordVersion, expiresAt }) {
      const expiry = String(expiresAt.getTime())
      return `${expiry}.${mac(linkId, passwordVersion, expiry).toString('base64url')}`
    },
    verify(cookie, { linkId, passwordVersion }, now) {
      const match = COOKIE.exec(cookie)
      if (!match) return false
      const [, expiry = '', signature = ''] = match
      const given = Buffer.from(signature, 'base64url')
      // canonical encoding only, so a cookie has exactly one valid form
      if (given.toString('base64url') !== signature) return false
      const expected = mac(linkId, passwordVersion, expiry)
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false
      return Number(expiry) > now.getTime()
    },
  }
}
