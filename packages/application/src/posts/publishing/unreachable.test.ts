import { describe, expect, test } from 'vitest'
import { afterUnreachable, attemptNumberOf, heldByFiles } from './context.js'

// What a destination does after Meta could not reach its files (§9.5).

const at = new Date('2026-12-29T14:30:00Z')
const minutes = (n: number) => new Date(at.getTime() + n * 60_000)
const first = { attempts: 0, verification: null }
const two = { otherHost: true }

describe('afterUnreachable', () => {
  test('a picture goes at once to its other address, then a round is counted', () => {
    const now = minutes(0)
    expect(afterUnreachable(first, two, 'image', at, now, now)).toEqual({
      nextAttemptAt: now,
      verification: { otherHost: true },
    })
    const other = { attempts: 0, verification: { otherHost: true } }
    expect(afterUnreachable(other, two, 'image', at, now, now)).toEqual({
      attempts: 1,
      nextAttemptAt: minutes(1),
      verification: {},
    })
  })

  test('a reel with a cover, where Meta does not say which file: the other address too', () => {
    const now = minutes(0)
    expect(afterUnreachable(first, two, null, at, now, now)?.nextAttemptAt).toEqual(now)
  })

  test('a video has one address: a round, and the pictures of its carousel stay where they are', () => {
    const now = minutes(0)
    expect(afterUnreachable(first, two, 'video', at, now, now)).toEqual({
      attempts: 1,
      nextAttemptAt: minutes(1),
      verification: {},
    })
  })

  test('a wait asked by Meta past the 60 minutes ends it now, on either address', () => {
    const now = minutes(0)
    expect(afterUnreachable(first, two, 'image', at, now, minutes(61))).toBeNull()
    expect(afterUnreachable(first, two, 'video', at, now, minutes(61))).toBeNull()
    expect(afterUnreachable(first, two, 'image', at, now, minutes(60))).not.toBeNull()
  })
})

describe('heldByFiles', () => {
  const held = (nextAttemptAt: Date | null, lastErrorCode = 'media_unreachable') => ({
    nextAttemptAt,
    lastErrorCode,
  })
  test('only the files, only up to 60 minutes', () => {
    expect(heldByFiles(held(minutes(41)), at, minutes(41))).toBe(true)
    expect(heldByFiles(held(minutes(41), 'meta_error'), at, minutes(41))).toBe(false)
    expect(heldByFiles(held(minutes(60)), at, minutes(61))).toBe(false)
  })

  test('a worker stopped meanwhile is another delay: the 15 minutes hold (D-77 b)', () => {
    expect(heldByFiles(held(minutes(-14)), at, minutes(50))).toBe(false)
    expect(heldByFiles(held(null), at, minutes(20))).toBe(false)
  })
})

test('the rounds on the files leave another error its own attempts', () => {
  expect(attemptNumberOf({ attempts: 6, lastErrorCode: 'media_unreachable' })).toBe(1)
  expect(attemptNumberOf({ attempts: 1, lastErrorCode: 'meta_error' })).toBe(2)
  expect(attemptNumberOf({ attempts: 0, lastErrorCode: null })).toBe(1)
})
