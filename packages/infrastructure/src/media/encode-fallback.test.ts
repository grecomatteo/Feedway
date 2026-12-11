import { expect, test } from 'vitest'
import { encodeWithFallback } from './ffmpeg.js'
import type { ToolRun } from './run-tool.js'

// A conversion that runs out of time with `medium` goes once more with `veryfast` (review 0.20.0).

const ran = (outcome: ToolRun['outcome'], code: number | null = 0): ToolRun => ({
  outcome,
  code,
  stdout: '',
  stderr: '',
  stderrMatched: false,
})

test('medium out of time: once more with veryfast and half the time', async () => {
  const calls: [string, number][] = []
  const run = await encodeWithFallback('medium', 600_000, (preset, timeoutMs) => {
    calls.push([preset, timeoutMs])
    return Promise.resolve(preset === 'medium' ? ran('timeout', null) : ran('exited'))
  })
  expect(calls).toEqual([
    ['medium', 600_000],
    ['veryfast', 300_000],
  ])
  expect(run.outcome).toBe('exited')
})

test('a conversion that ends, fails or is stopped is not run again; nor veryfast out of time', async () => {
  for (const [preset, first] of [
    ['medium', ran('exited')],
    ['medium', ran('exited', 1)],
    ['medium', ran('aborted', null)],
    ['veryfast', ran('timeout', null)],
  ] as const) {
    let calls = 0
    const run = await encodeWithFallback(preset, 1000, () => {
      calls++
      return Promise.resolve(first)
    })
    expect(calls).toBe(1)
    expect(run).toBe(first)
  }
})
