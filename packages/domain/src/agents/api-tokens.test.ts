import { describe, expect, test } from 'vitest'
import {
  API_TOKEN_PREFIX,
  apiTokenExpiry,
  checkApiTokenInput,
  isApiTokenFormat,
  looksLikeApiToken,
} from './api-tokens.js'

describe('personal tokens', () => {
  test('a token is recognized by its prefix, and its form is checked before any lookup', () => {
    const token = `${API_TOKEN_PREFIX}${'a'.repeat(43)}`
    expect(looksLikeApiToken(token)).toBe(true)
    expect(isApiTokenFormat(token)).toBe(true)
    expect(looksLikeApiToken('eyJhbGciOi.x.y')).toBe(false)
    expect(isApiTokenFormat(`${API_TOKEN_PREFIX}short`)).toBe(false)
    expect(isApiTokenFormat(`${API_TOKEN_PREFIX}${'a'.repeat(42)}!`)).toBe(false)
    expect(isApiTokenFormat(`${API_TOKEN_PREFIX}${'a'.repeat(44)}`)).toBe(false)
  })

  test('the input keeps a trimmed name, the scopes in order and the expiry chosen', () => {
    expect(
      checkApiTokenInput(
        { name: '  n8n di Matteo ', scopes: ['drafts', 'read'], expiresInDays: 90 },
        'schedule',
      ),
    ).toEqual({
      ok: true,
      value: { name: 'n8n di Matteo', scopes: ['read', 'drafts'], expiresInDays: 90 },
    })
    expect(
      checkApiTokenInput({ name: 'Script', scopes: ['read'], expiresInDays: null }, 'read'),
    ).toEqual({ ok: true, value: { name: 'Script', scopes: ['read'], expiresInDays: null } })
  })

  test('the input refuses an empty or rich name, no reading, a scope above the ceiling, an odd expiry', () => {
    const base = { name: 'Script', scopes: ['read'], expiresInDays: 30 }
    expect(checkApiTokenInput({ ...base, name: '   ' }, 'publish')).toEqual({
      ok: false,
      field: 'name',
    })
    expect(checkApiTokenInput({ ...base, name: 'a'.repeat(61) }, 'publish')).toEqual({
      ok: false,
      field: 'name',
    })
    expect(checkApiTokenInput({ ...base, name: 'Script‮' }, 'publish')).toEqual({
      ok: false,
      field: 'name',
    })
    expect(checkApiTokenInput({ ...base, scopes: ['drafts'] }, 'publish')).toEqual({
      ok: false,
      field: 'scopes',
      reason: 'READ_REQUIRED',
    })
    expect(checkApiTokenInput({ ...base, scopes: ['read', 'publish'] }, 'schedule')).toEqual({
      ok: false,
      field: 'scopes',
      reason: 'ABOVE_MAX',
    })
    expect(checkApiTokenInput({ ...base, scopes: ['read', 'admin'] }, 'publish')).toEqual({
      ok: false,
      field: 'scopes',
      reason: 'UNKNOWN',
    })
    expect(checkApiTokenInput({ ...base, expiresInDays: 12 }, 'publish')).toEqual({
      ok: false,
      field: 'expiresInDays',
    })
  })

  test('the expiry is that many days from now, or none', () => {
    const now = new Date('2026-12-01T10:00:00Z')
    expect(apiTokenExpiry(now, 30)).toEqual(new Date('2026-12-31T10:00:00Z'))
    expect(apiTokenExpiry(now, null)).toBeNull()
  })
})
