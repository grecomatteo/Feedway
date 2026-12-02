import { expect, test } from 'vitest'
import { poolSizeOf } from './runtime.js'

// The worker's connections grow with the publishing calls at once (plan 11 Task 7): the short
// transaction after each Meta call must find a connection when the peak's calls end together.

test('the worker has a connection for every two publishing calls, never fewer than 5', () => {
  expect(poolSizeOf('worker')).toBe(10)
  expect(poolSizeOf('worker', 50)).toBe(25)
  expect(poolSizeOf('worker', 4)).toBe(5)
  expect(poolSizeOf('web', 50)).toBe(10)
  expect(poolSizeOf('mcp')).toBe(5)
})
