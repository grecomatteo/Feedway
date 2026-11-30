import { describe, expect, test } from 'vitest'
import {
  DEFAULT_SHARE_LINK_OPTIONS,
  checkShareLabel,
  checkShareLinkOptions,
  checkSharePassword,
  isShareToken,
  newShareToken,
  readShareLinkOptions,
  shareLinkState,
} from './share-link.js'

describe('the state of a link', () => {
  const now = new Date('2026-12-01T10:00:00Z')
  test('active until the instant it expires, expired from that instant on', () => {
    const link = { revokedAt: null, expiresAt: new Date('2026-12-01T10:00:00.001Z') }
    expect(shareLinkState(link, now)).toBe('active')
    expect(shareLinkState(link, new Date('2026-12-01T10:00:00.001Z'))).toBe('expired')
    expect(shareLinkState({ revokedAt: null, expiresAt: null }, now)).toBe('active')
  })
  test('a revoked link stays revoked, whatever its expiry', () => {
    const revoked = { revokedAt: new Date('2026-11-30T10:00:00Z'), expiresAt: new Date(0) }
    expect(shareLinkState(revoked, now)).toBe('revoked')
  })
})

describe('the options of a link', () => {
  test('the defaults: everything shown, no limit of days', () => {
    expect(DEFAULT_SHARE_LINK_OPTIONS).toEqual({
      caption: true,
      previews: true,
      published: true,
      plan: true,
      nextDays: null,
    })
  })
  test('a change keeps the options it does not name', () => {
    expect(
      checkShareLinkOptions({ caption: false, nextDays: 60 }, DEFAULT_SHARE_LINK_OPTIONS),
    ).toEqual({ ok: true, value: { ...DEFAULT_SHARE_LINK_OPTIONS, caption: false, nextDays: 60 } })
  })
  test('an unknown option, or a value out of the list, is refused with its name', () => {
    expect(checkShareLinkOptions({ notes: true })).toEqual({ ok: false, field: 'notes' })
    expect(checkShareLinkOptions({ nextDays: 45 })).toEqual({ ok: false, field: 'nextDays' })
    expect(checkShareLinkOptions({ plan: 'yes' })).toEqual({ ok: false, field: 'plan' })
  })
  test('what the database holds is read with the defaults for what is missing or unknown', () => {
    expect(readShareLinkOptions({ caption: false, notes: true, nextDays: 45 })).toEqual({
      ...DEFAULT_SHARE_LINK_OPTIONS,
      caption: false,
    })
    expect(readShareLinkOptions(null)).toEqual(DEFAULT_SHARE_LINK_OPTIONS)
  })
})

describe('the token of a link', () => {
  test('32 base62 characters, from the random bytes given', () => {
    let next = 0
    const bytes = (n: number) => Uint8Array.from({ length: n }, () => next++ % 256)
    const token = newShareToken(bytes)
    expect(token).toMatch(/^[A-Za-z0-9]{32}$/)
    expect(isShareToken(token)).toBe(true)
  })
  test('bytes that would favour some characters are skipped, not folded', () => {
    // 248 and above are thrown away: 248 = 4 × 62
    const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i % 2 ? 255 : 61))
    expect(newShareToken(bytes)).toBe('9'.repeat(32))
  })
  test('another form is not a token', () => {
    expect(isShareToken('a'.repeat(31))).toBe(false)
    expect(isShareToken(`${'a'.repeat(31)}-`)).toBe(false)
  })
})

describe('the name and the password of a link', () => {
  test('the name is trimmed, from 1 to 60 characters', () => {
    expect(checkShareLabel('  Per   Marco ')).toEqual({ ok: true, value: 'Per Marco' })
    expect(checkShareLabel('   ').ok).toBe(false)
    expect(checkShareLabel('x'.repeat(61)).ok).toBe(false)
  })
  test('a password has at least 8 characters, at most 128', () => {
    expect(checkSharePassword('1234567')).toBe(false)
    expect(checkSharePassword('12345678')).toBe(true)
    expect(checkSharePassword('x'.repeat(129))).toBe(false)
  })
})
