import { randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { createShareCookies } from './share-cookies.js'

const key = randomBytes(32)
const cookies = createShareCookies(key)
const now = new Date('2026-12-01T10:00:00Z')
const later = new Date('2026-12-01T22:00:00Z')
const link = { linkId: '0193a1b2-0000-7000-8000-000000000001', passwordVersion: 2 }

describe('the cookie of a link with a password', () => {
  test('opens its link, with its password, until it expires', () => {
    const cookie = cookies.sign({ ...link, expiresAt: later })
    expect(cookies.verify(cookie, link, now)).toBe(true)
    expect(cookies.verify(cookie, link, later)).toBe(false)
  })

  test('a new password closes it; it never opens another link', () => {
    const cookie = cookies.sign({ ...link, expiresAt: later })
    expect(cookies.verify(cookie, { ...link, passwordVersion: 3 }, now)).toBe(false)
    expect(
      cookies.verify(cookie, { ...link, linkId: '0193a1b2-0000-7000-8000-000000000002' }, now),
    ).toBe(false)
  })

  test('another key, a changed expiry or a changed signature do not open', () => {
    const cookie = cookies.sign({ ...link, expiresAt: later })
    expect(createShareCookies(randomBytes(32)).verify(cookie, link, now)).toBe(false)
    const [expiry, mac] = cookie.split('.') as [string, string]
    expect(cookies.verify(`${String(Number(expiry) + 1000)}.${mac}`, link, now)).toBe(false)
    expect(cookies.verify(`${expiry}.${mac.slice(0, -2)}AA`, link, now)).toBe(false)
    for (const bad of ['', '.', 'x.y', `${expiry}.${mac}.z`, expiry])
      expect(cookies.verify(bad, link, now)).toBe(false)
  })
})
