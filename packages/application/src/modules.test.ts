import {
  AGENT_SCOPES,
  ALL_PERMISSIONS,
  OUTBOX_EVENT_TYPES,
  PLATFORM_PERMISSIONS,
} from '@app/domain'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import type { QueueName } from './ports/job-queue.js'
import type { ModuleDefinition } from './module-definition.js'
import {
  MODULES,
  calendarEntrySources,
  enabledModules,
  mcpToolsOf,
  userAnonymizedHandlers,
} from './modules.js'

// Permissions of modules not written yet: listed so a new one is never forgotten.
const FUTURE_PERMISSIONS: readonly string[] = []

// Every queue: the Record type fails to compile when a queue is added without an entry here.
const ALL_QUEUES: Record<QueueName, true> = {
  'system.selftest': true,
  'identity.security_email': true,
  'identity.password_reset_email': true,
  'identity.account_locked_notice': true,
  'identity.account_locked_notice_email': true,
  'identity.account_recovery_email': true,
  'identity.email_change': true,
  'identity.data_export': true,
  'identity.retention': true,
  'identity.anonymization_notice': true,
  'accounts.sync': true,
  'accounts.health': true,
  'accounts.daily': true,
  'accounts.avatar': true,
  'media.delete_files': true,
  'media.process': true,
  'media.publish_copies': true,
  'media.import_url': true,
  'media.uploads_cleanup': true,
  'media.publish_copies_cleanup': true,
  'target.prepare': true,
  'target.publish': true,
  'target.reconcile': true,
  'target.verify': true,
  'scheduler.reconcile': true,
  'notify.dispatch': true,
  'notify.deliver': true,
  'notify.deliver_platform': true,
  'telegram.poll': true,
  'report.daily': true,
  'report.digest': true,
  'plan.due_scan': true,
  'posts.drafts_cleanup': true,
  'bulk.import': true,
  'posts.collaborators_refresh': true,
  'maintenance.cleanup': true,
  'insights.collect': true,
  'insights.scan': true,
  'insights.account': true,
  'insights.post': true,
}

test('each module has its own name', () => {
  const names = MODULES.map((m) => m.name)
  expect(new Set(names).size).toBe(names.length)
})

test('every permission belongs to exactly one module, or to a module still to come', () => {
  const claimed = MODULES.flatMap((m) => m.permissions)
  expect(new Set(claimed).size).toBe(claimed.length)
  expect([...claimed, ...FUTURE_PERMISSIONS].sort()).toEqual(
    [...ALL_PERMISSIONS, ...PLATFORM_PERMISSIONS].sort(),
  )
})

test('every queue belongs to exactly one module', () => {
  const claimed = MODULES.flatMap((m) => m.queues)
  expect(new Set(claimed).size).toBe(claimed.length)
  expect([...claimed].sort()).toEqual(Object.keys(ALL_QUEUES).sort())
})

test('every outbox event has exactly one kind of notification, from one module', () => {
  const claimed = MODULES.flatMap((m) => m.notificationKinds ?? []).map((k) => k.type)
  expect(new Set(claimed).size).toBe(claimed.length)
  expect([...claimed].sort()).toEqual([...OUTBOX_EVENT_TYPES].sort())
})

test('the anonymization handlers come from the modules, in their order', () => {
  expect(userAnonymizedHandlers()).toEqual(MODULES.flatMap((m) => m.onUserAnonymized ?? []))
})

test('a module that can be turned off is on until the agency settings say false (plan 09 P2)', () => {
  const source = { id: 'plan', entries: () => Promise.resolve([]) }
  const plan: ModuleDefinition = {
    name: 'plan',
    permissions: [],
    queues: [],
    calendarEntries: source,
  }
  const posts: ModuleDefinition = { name: 'posts', permissions: [], queues: [] }
  const modules = [posts, plan]
  expect(enabledModules({}, modules)).toEqual(modules)
  expect(enabledModules({ modules: { plan: true } }, modules)).toEqual(modules)
  expect(enabledModules({ modules: 'boh' }, modules)).toEqual(modules)
  expect(enabledModules({ modules: { plan: false } }, modules)).toEqual([posts])
  // a module that cannot be turned off stays on
  expect(enabledModules({ modules: { posts: false } }, modules)).toEqual(modules)
  expect(calendarEntrySources(enabledModules({}, modules))).toEqual([source])
  expect(calendarEntrySources(enabledModules({ modules: { plan: false } }, modules))).toEqual([])
})

describe('the MCP tools of the modules (spec agenti e MCP §5.2)', () => {
  const tools = mcpToolsOf(MODULES)

  test('each has a unique name in snake_case, a title for the person and a description', () => {
    const names = tools.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/)
      expect(tool.title.trim()).not.toBe('')
      expect(tool.title).not.toMatch(/[_.]/)
      expect(tool.description.length).toBeGreaterThan(40)
      expect(tool.description.length).toBeLessThan(2000)
    }
  })

  test('a read-only tool needs only reading, and only a tool that changes something is destructive', () => {
    for (const tool of tools) {
      expect(AGENT_SCOPES).toContain(tool.scope)
      if (tool.annotations.readOnly) {
        expect(tool.scope, tool.name).toBe('read')
        expect(tool.annotations.destructive, tool.name).toBe(false)
      }
    }
  })

  test('every input is a strict object, without the key the server adds to the writes', () => {
    for (const tool of tools) {
      expect(tool.input, tool.name).toBeInstanceOf(z.ZodObject)
      const shape = (tool.input as z.ZodObject).shape
      expect(Object.keys(shape), tool.name).not.toContain('idempotencyKey')
      // strict: an unknown field fails instead of being dropped
      expect(tool.input.safeParse({ unknownField: 1 }).success, tool.name).toBe(false)
      expect(tool.output, tool.name).toBeInstanceOf(z.ZodObject)
    }
  })

  test('get_context is there, as the first thing an agent reads', () => {
    expect(tools.map((t) => t.name)).toContain('get_context')
  })
})
