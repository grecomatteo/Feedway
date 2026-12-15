import { describe, expect, it } from 'vitest'
import { PER_ADDRESS_PER_HOUR, PER_DAY, takeDemoSlot, type DemoLimitStore } from './demo-limit.ts'

// The limit of the demo form (test of 0.20.0, B.6 and point 10).

function memoryStore() {
  const values = new Map<string, string>()
  const ttls = new Map<string, number>()
  const store: DemoLimitStore = {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    put: (key, value, { expirationTtl }) => {
      values.set(key, value)
      ttls.set(key, expirationTtl)
      return Promise.resolve()
    },
  }
  return { store, values, ttls }
}

const now = Date.UTC(2026, 11, 15, 10, 0)

describe('takeDemoSlot', () => {
  it('lets five requests an hour from one address go, then stops it; another address goes', async () => {
    const { store } = memoryStore()
    for (let i = 0; i < PER_ADDRESS_PER_HOUR; i++)
      expect(await takeDemoSlot(store, '203.0.113.7', now + i)).toBe('ok')
    expect(await takeDemoSlot(store, '203.0.113.7', now + 10)).toBe('address')
    expect(await takeDemoSlot(store, '198.51.100.2', now + 10)).toBe('ok')
    // the next hour the address goes again
    expect(await takeDemoSlot(store, '203.0.113.7', now + 3_600_000)).toBe('ok')
  })

  it('stops everybody past the requests of a day, and counts no more once there', async () => {
    const { store, values } = memoryStore()
    for (let i = 0; i < PER_DAY; i++)
      expect(await takeDemoSlot(store, `10.0.${String(Math.floor(i / 5))}.${String(i)}`, now)).toBe(
        'ok',
      )
    const keys = values.size
    expect(await takeDemoSlot(store, '192.0.2.1', now)).toBe('day')
    expect(values.size).toBe(keys)
  })

  it('keeps the address only as a hash, for two hours at most', async () => {
    const { store, values, ttls } = memoryStore()
    await takeDemoSlot(store, '203.0.113.7', now)
    const addressKey = [...values.keys()].find((k) => k.startsWith('ip:')) ?? ''
    expect(addressKey).not.toContain('203.0.113.7')
    expect(addressKey).toMatch(/^ip:\d+:[0-9a-f]{64}$/)
    expect(ttls.get(addressKey)).toBe(7_200)
  })

  it('without the namespace, or when KV fails, the form keeps working', async () => {
    expect(await takeDemoSlot(undefined, '203.0.113.7', now)).toBe('ok')
    const broken: DemoLimitStore = {
      get: () => Promise.reject(new Error('KV down')),
      put: () => Promise.reject(new Error('KV down')),
    }
    expect(await takeDemoSlot(broken, '203.0.113.7', now)).toBe('ok')
  })
})
