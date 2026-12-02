import { PREPARE_LEAD_MINUTES } from '@app/domain'
import { expect, test } from 'vitest'
import { peakMinute } from './seed.ts'

// The peak is measured as it happens for real: its preparations start their lead before the time
// (plan 11 Task 7), not all in the publishing minute.

test('the peak is on a whole minute past the preparations’ lead', () => {
  const now = new Date('2026-12-01T18:00:20Z')
  const at = peakMinute(now)
  expect(at.getUTCSeconds()).toBe(0)
  expect(at.getTime() - now.getTime()).toBeGreaterThan(PREPARE_LEAD_MINUTES * 60_000)
  expect(at.toISOString()).toBe('2026-12-01T18:18:00.000Z')
})
