import { describe, expect, test } from 'vitest'
import { canonical, inputHash } from './tools.js'

describe('the hash of an idempotent input', () => {
  test('does not depend on the order of the keys or on missing fields', () => {
    expect(inputHash('t', { a: 1, b: [2, { c: 3, d: undefined }] })).toBe(
      inputHash('t', { b: [2, { c: 3 }], a: 1 }),
    )
  })

  test('tells two dates apart', () => {
    expect(inputHash('t', { at: new Date(1) })).not.toBe(inputHash('t', { at: new Date(2) }))
    expect(canonical({ at: new Date(0) })).toEqual({ at: { $date: '1970-01-01T00:00:00.000Z' } })
  })

  test('refuses what JSON would empty instead of hashing it as {}', () => {
    expect(() => inputHash('t', { tags: new Set(['a']) })).toThrow(TypeError)
    expect(() => inputHash('t', { m: new Map() })).toThrow(TypeError)
  })

  test('depends on the tool', () => {
    expect(inputHash('a', {})).not.toBe(inputHash('b', {}))
  })
})
