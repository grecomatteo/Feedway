import { describe, expect, test } from 'vitest'
import {
  afterUnreachable,
  attemptNumberOf,
  countMaybeFile,
  heldByFiles,
  lateLimitOf,
} from './context.js'

// What a destination does after Meta could not reach its files (§9.5).

const at = new Date('2026-12-29T14:30:00Z')
const minutes = (n: number) => new Date(at.getTime() + n * 60_000)
const first = { attempts: 0, verification: null }
const two = { otherHost: true }

const DAY = 24 * 60

describe('afterUnreachable', () => {
  test('a picture goes at once to its other address, then a round is counted', () => {
    const now = minutes(-15)
    expect(afterUnreachable(first, two, 'image', at, now, now)).toEqual({
      patch: { nextAttemptAt: now, verification: { otherHost: true, filesHeld: true } },
      tell: false,
    })
    const other = { attempts: 0, verification: { otherHost: true, filesHeld: true } }
    expect(afterUnreachable(other, two, 'image', at, now, now)).toEqual({
      patch: { attempts: 1, nextAttemptAt: minutes(-14), verification: { filesHeld: true } },
      tell: false,
    })
  })

  test('a reel with a cover, where Meta does not say which file: the other address too', () => {
    const now = minutes(0)
    expect(afterUnreachable(first, two, null, at, now, now)?.patch.nextAttemptAt).toEqual(now)
  })

  test('a video has one address: a round, and the pictures of its carousel stay where they are', () => {
    const now = minutes(0)
    expect(afterUnreachable(first, two, 'video', at, now, now)?.patch).toEqual({
      attempts: 1,
      nextAttemptAt: minutes(1),
      verification: { filesHeld: true },
    })
  })

  test('for a day, every 10 minutes; past it no more', () => {
    const late = { attempts: 100, verification: { filesHeld: true, delayTold: true } }
    expect(
      afterUnreachable(late, two, 'video', at, minutes(DAY - 10), minutes(DAY - 10))?.patch
        .nextAttemptAt,
    ).toEqual(minutes(DAY))
    expect(afterUnreachable(late, two, 'video', at, minutes(DAY - 9), minutes(DAY - 9))).toBeNull()
  })

  test('the day counts from «Riprova»', () => {
    const again = { attempts: 0, verification: { retriedAt: minutes(DAY).toISOString() } }
    const now = minutes(DAY + 60)
    expect(afterUnreachable(again, two, 'video', at, now, now)).not.toBeNull()
  })

  test('the people are told once, when the next attempt is more than 5 minutes late', () => {
    const told = (now: number, verification: unknown) =>
      afterUnreachable({ attempts: 3, verification }, two, 'video', at, minutes(now), minutes(now))
    expect(told(-5, null)?.tell).toBe(false)
    expect(told(-4, null)).toMatchObject({
      tell: true,
      patch: { verification: { filesHeld: true, delayTold: true } },
    })
    expect(told(6, { delayTold: true })).toMatchObject({
      tell: false,
      patch: { verification: { delayTold: true } },
    })
  })
})

describe('heldByFiles', () => {
  const held = { verification: { filesHeld: true }, nextAttemptAt: minutes(600) }
  test('up to a day late, only when the files were the cause', () => {
    expect(heldByFiles(held, at, minutes(600))).toBe(true)
    expect(heldByFiles({ ...held, verification: null }, at, minutes(600))).toBe(false)
    const last = { ...held, nextAttemptAt: minutes(DAY) }
    expect(heldByFiles(last, at, minutes(DAY))).toBe(true)
    expect(heldByFiles(last, at, minutes(DAY + 1))).toBe(false)
  })

  test('a step missed by a worker stopped, or by a restored backup, does not go on (D-77 b)', () => {
    expect(heldByFiles(held, at, minutes(616))).toBe(false)
    expect(heldByFiles({ ...held, nextAttemptAt: null }, at, minutes(600))).toBe(false)
  })

  test('the time a new attempt may be set for follows the same day', () => {
    expect(lateLimitOf(at, held)).toEqual(minutes(DAY))
    expect(lateLimitOf(at, { verification: null })).toEqual(minutes(15))
  })
})

test('the rounds on the files leave another error its own attempts', () => {
  const held = { attempts: 6, lastErrorCode: 'media_unreachable' }
  expect(attemptNumberOf(held, 'meta_error')).toBe(1)
  expect(attemptNumberOf({ attempts: 1, lastErrorCode: 'meta_error' }, 'meta_error')).toBe(2)
  expect(attemptNumberOf({ attempts: 0, lastErrorCode: null }, 'meta_error')).toBe(1)
  // a Page's video, whose files have no rounds of their own: three attempts, not one a minute
  expect(attemptNumberOf({ ...held, attempts: 1 }, 'media_unreachable')).toBe(2)
})

describe('countMaybeFile', () => {
  const twice = { verification: { filesHeld: true, maybeFile: 2 } }

  test('the third in a row with the host answering refuses the file', () => {
    expect(countMaybeFile(first, two, 'video', 'answers')).toEqual({ count: 1, refused: false })
    expect(countMaybeFile(twice, two, 'video', 'answers')).toEqual({ count: 3, refused: true })
  })

  test('a host down starts again, one not measured leaves the count', () => {
    expect(countMaybeFile(twice, two, 'video', 'down')).toEqual({ count: 0, refused: false })
    expect(countMaybeFile(twice, two, 'video', 'unknown')).toEqual({ count: 2, refused: false })
  })

  test('a reel with a cover: the round counts once, not at the change of address', () => {
    expect(countMaybeFile(twice, two, null, 'answers')).toEqual({ count: 2, refused: false })
    const other = { verification: { ...twice.verification, otherHost: true } }
    expect(countMaybeFile(other, two, null, 'answers')).toEqual({ count: 3, refused: true })
  })
})
