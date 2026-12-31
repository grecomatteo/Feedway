import { describe, expect, test } from 'vitest'
import { classifyMetaError, MetaError } from './errors.js'
import { publishCallError } from './publish-support.js'

const now = new Date('2026-12-15T10:00:00Z')
const metaError = (code: number, subcode: number | null) =>
  new MetaError({ ...classifyMetaError(code, subcode), metaCode: code, subcode })

describe('publishCallError', () => {
  test.each([
    [324, 2069019, '324/2069019'],
    [389, null, '389'],
    [9004, 2207052, '9004/2207052'],
  ])(
    'a file Meta could not fetch (%i/%s) is tried again: no post came out',
    (code, sub, platformCode) => {
      expect(publishCallError(metaError(code, sub), now)).toMatchObject({
        kind: 'transient',
        code: 'media_unreachable',
        platformCode,
      })
    },
  )

  test('a server error may come after the post went out: uncertain (D-105.11)', () => {
    expect(publishCallError(metaError(1, null), now).kind).toBe('uncertain')
  })

  test('a download that timed out (2207003) on the call that publishes stays uncertain', () => {
    expect(publishCallError(metaError(-2, 2207003), now)).toMatchObject({
      kind: 'uncertain',
      code: 'media_unreachable',
    })
  })

  test('324 without its subcode stays a file refused for good', () => {
    expect(publishCallError(metaError(324, null), now)).toMatchObject({
      kind: 'permanent',
      code: 'media_rejected',
    })
  })
})
