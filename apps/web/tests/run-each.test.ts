import { describe, expect, it } from 'vitest'
import { runEach } from '../app/utils/run-each.ts'

describe('runEach', () => {
  it('runs every item and tells which ones failed, in their order', async () => {
    const out = await runEach([1, 2, 3, 4, 5], async (n) => {
      await new Promise((r) => setTimeout(r, 5 - n))
      if (n % 2 === 0) throw new Error(`no ${String(n)}`)
      return n * 10
    })
    expect(out.done).toEqual([1, 3, 5])
    expect(out.failed.map((f) => f.item)).toEqual([2, 4])
    expect((out.failed[0]?.error as Error).message).toBe('no 2')
  })

  it('keeps no more than `at` calls running at once', async () => {
    let running = 0
    let most = 0
    await runEach(
      Array.from({ length: 10 }, (_, i) => i),
      async () => {
        running += 1
        most = Math.max(most, running)
        await new Promise((r) => setTimeout(r, 2))
        running -= 1
      },
      3,
    )
    expect(most).toBe(3)
  })

  it('does nothing without items', async () => {
    expect(await runEach([], () => Promise.resolve())).toEqual({ done: [], failed: [] })
  })
})
