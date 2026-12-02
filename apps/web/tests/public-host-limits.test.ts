import { expect, test } from 'vitest'
import { createAddressLimits } from '../server/public-host/address-limits.ts'

const limits = { requestsPerMinute: 3, missesPer10Minutes: 2, maxAddresses: 2 }

test('an address over its requests per minute waits for the next minute, the others do not', () => {
  const l = createAddressLimits(limits)
  for (let i = 0; i < 3; i++) expect(l.check('203.0.113.1', 0).allowed).toBe(true)
  expect(l.check('203.0.113.1', 10_000)).toEqual({
    allowed: false,
    reason: 'requests',
    retryAfterSeconds: 50,
  })
  expect(l.check('203.0.113.2', 10_000).allowed).toBe(true)
  expect(l.check('203.0.113.1', 60_000).allowed).toBe(true)
})

test('after its misses an address gets nothing for the rest of ten minutes', () => {
  const l = createAddressLimits(limits)
  l.miss('203.0.113.1', 0)
  expect(l.check('203.0.113.1', 1000).allowed).toBe(true)
  l.miss('203.0.113.1', 1000)
  expect(l.check('203.0.113.1', 2000)).toEqual({
    allowed: false,
    reason: 'misses',
    retryAfterSeconds: 598,
  })
  expect(l.check('203.0.113.1', 600_000).allowed).toBe(true)
})

test('an unknown address is never limited, and memory stays bounded', () => {
  const l = createAddressLimits(limits)
  for (let i = 0; i < 10; i++) expect(l.check(null, 0).allowed).toBe(true)
  l.miss('203.0.113.1', 0)
  l.miss('203.0.113.1', 0)
  l.check('203.0.113.2', 0)
  // a third address pushes the oldest out
  l.check('203.0.113.3', 0)
  expect(l.check('203.0.113.1', 0).allowed).toBe(true)
})
