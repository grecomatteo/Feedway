import { expect, test } from 'vitest'
import { oneAtATime } from './one-at-a-time.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

test('tasks of one key never overlap, those of another key do', async () => {
  const queue = oneAtATime()
  const seen: string[] = []
  const task = (name: string) => async () => {
    seen.push(`${name}:start`)
    await tick()
    seen.push(`${name}:end`)
    return name
  }
  const results = await Promise.all([
    queue('session-1', task('a')),
    queue('session-1', task('b')),
    queue('session-2', task('c')),
  ])
  expect(results).toEqual(['a', 'b', 'c'])
  expect(seen.indexOf('a:end')).toBeLessThan(seen.indexOf('b:start'))
  expect(seen.indexOf('c:start')).toBeLessThan(seen.indexOf('a:end'))
})

test('a task that fails does not block the next one', async () => {
  const queue = oneAtATime()
  const failed = queue('session-1', () => Promise.reject(new Error('rifiutato')))
  const next = queue('session-1', () => Promise.resolve('dopo'))
  await expect(failed).rejects.toThrow('rifiutato')
  await expect(next).resolves.toBe('dopo')
})
