import { expect, test } from 'vitest'
import { addressKey, createAddressLimits } from '../server/public-host/address-limits.ts'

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

test('an IPv6 address counts by its /64, an IPv4 one whole', () => {
  expect(addressKey('203.0.113.1')).toBe('203.0.113.1')
  expect(addressKey('::ffff:203.0.113.1')).toBe('203.0.113.1')
  expect(addressKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64')
  expect(addressKey('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64')
  expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
  expect(addressKey('::1')).toBe('0:0:0:0::/64')
  expect(addressKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  // not an address: counted as it is
  expect(addressKey('2001:db8::1::2')).toBe('2001:db8::1::2')

  const l = createAddressLimits(limits)
  l.miss('2001:db8:1:2::a', 0)
  l.miss('2001:db8:1:2::b', 0)
  expect(l.check('2001:db8:1:2:ffff::c', 1000)).toMatchObject({ allowed: false, reason: 'misses' })
  expect(l.check('2001:db8:1:3::a', 1000).allowed).toBe(true)
})

test('a full map drops the expired entries at most once a minute, then the oldest', () => {
  const l = createAddressLimits(limits)
  l.miss('203.0.113.1', 0)
  l.miss('203.0.113.1', 0)
  l.check('203.0.113.2', 0)
  // the first sweep (at 1s) finds nothing expired, the oldest makes room
  l.check('203.0.113.3', 1000)
  // a block still running survives a later sweep: only expired entries go
  l.miss('203.0.113.4', 2000)
  l.miss('203.0.113.4', 2000)
  l.check('203.0.113.5', 61_000)
  expect(l.check('203.0.113.4', 62_000)).toMatchObject({ allowed: false, reason: 'misses' })
})
