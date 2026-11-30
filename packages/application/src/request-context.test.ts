import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { auditOrigin } from './request-context.js'

describe('auditOrigin', () => {
  test('a request without a source is the panel', () => {
    expect(auditOrigin({ ip: '203.0.113.7' })).toEqual({ source: 'panel', ip: '203.0.113.7' })
  })

  test('an agent keeps its source and says which connection acted', () => {
    const agent = { via: 'Claude', connectionId: '0193a0f1-0000-7000-8000-000000000001' }
    const origin = auditOrigin({ ip: null, source: 'mcp', agent })
    expect(origin).toEqual({ source: 'mcp', ip: null, agent })
    // a copy: the log entry cannot be changed through the request afterwards
    expect(origin.agent).not.toBe(agent)
  })

  test('a token of the API without an agent is the API', () => {
    expect(auditOrigin({ ip: null, source: 'api' })).toEqual({ source: 'api', ip: null })
  })

  test('an agent cannot pass for the panel', () => {
    const agent = { via: 'Claude', connectionId: 'c' }
    expect(() => auditOrigin({ ip: null, agent })).toThrow(/panel/)
    expect(() => auditOrigin({ ip: null, source: 'panel', agent })).toThrow(/panel/)
  })
})

// plan 10 Task M1: the use cases read the origin from the request, never write it by hand
test('no use case writes the panel as the source of a log entry', () => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
        if (/source:\s*['"]panel['"]/.test(readFileSync(path, 'utf8'))) offenders.push(path)
    }
  }
  walk(root)
  expect(offenders).toEqual([])
})
