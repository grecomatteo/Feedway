import { describe, expect, test } from 'vitest'
import { displayName, fittedName } from './uploads.js'

describe('displayName', () => {
  test.each([
    ['direction overrides', 'fattura‮gpj.exe', 'fatturagpj.exe'],
    ['isolates and marks', '⁦a⁩‎؜b', 'ab'],
    ['zero-width and joiners', 'fo​to‍⁠.jpg', 'foto.jpg'],
    ['line separators and BOM', '﻿video  .mp4', 'video.mp4'],
    ['control characters', 'a\u0000b\u001fc\u007fd\u0085.png', 'abcd.png'],
  ])('removes %s', (_, name, shown) => {
    expect(displayName(name)).toBe(shown)
  })

  test('keeps letters, accents and spaces', () => {
    expect(displayName('  Città 2026 – estate.jpg ')).toBe('Città 2026 – estate.jpg')
  })

  test.each(['', '​‮', 'x'.repeat(256)])('refuses %j', (name) => {
    expect(() => displayName(name)).toThrow(expect.objectContaining({ code: 'VALIDATION' }))
  })
})

describe('fittedName (review 0.20.0)', () => {
  test('a long name from another server is cut to 255, its extension kept', () => {
    const long = `${'foto-del-forno-'.repeat(30)}.jpeg`
    const fitted = fittedName(long)
    expect(fitted).toHaveLength(255)
    expect(fitted.endsWith('.jpeg')).toBe(true)
    expect(displayName(fitted)).toBe(fitted)
    expect(fittedName('corto.png')).toBe('corto.png')
    expect(fittedName('x'.repeat(300))).toHaveLength(255)
    // an emoji across the cut goes whole
    const emoji = fittedName(`${'a'.repeat(254)}😀${'b'.repeat(10)}`)
    expect(emoji).toBe('a'.repeat(254))
  })
})
