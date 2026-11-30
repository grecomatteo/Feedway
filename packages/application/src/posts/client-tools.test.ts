import { describe, expect, test } from 'vitest'
import { clientMatchScore, normalizeName } from './client-tools.js'

describe('a client found from the name the person says', () => {
  const forno = { name: 'Forno Luce', usernames: ['fornoluce.bari'] }

  test('ignores case, accents and punctuation', () => {
    expect(normalizeName('  Forno-Lùce!  ')).toBe('forno luce')
    expect(clientMatchScore('forno luce', forno)).toBe(100)
    expect(clientMatchScore('FornoLuce', forno)).toBe(95)
  })

  test('the start, the initials, the words and the username all count, in this order', () => {
    const start = clientMatchScore('forno l', forno)
    const initials = clientMatchScore('FL', forno)
    const words = clientMatchScore('luce forno', forno)
    const username = clientMatchScore('@fornoluce.bari', forno)
    expect(start).toBeGreaterThan(initials)
    expect(initials).toBeGreaterThan(words)
    expect(username).toBeGreaterThan(start)
    expect(words).toBeGreaterThan(0)
  })

  test('a name that is not there scores nothing', () => {
    expect(clientMatchScore('pizzeria', forno)).toBe(0)
    expect(clientMatchScore('   ', forno)).toBe(0)
    // two letters are not enough to match inside a username
    expect(clientMatchScore('ba', forno)).toBe(0)
  })
})
