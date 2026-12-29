import {
  DEFAULT_NOTIFICATION_SETTINGS,
  channelsFor,
  recipientsFor,
  type OutboxEventType,
  type RecipientFacts,
} from '@app/domain'
import { expect, test } from 'vitest'
import { MODULES } from './modules.js'

// The registered kinds against the table of plan 08, Scelta 4 (§12.2 read with §10.2), with a
// person who chose nothing.
const facts: RecipientFacts = {
  schedulers: ['ada'],
  workspaceManagers: ['bea'],
  workspacePreparers: ['fede'],
  initiators: ['gino'],
  orgAdmins: ['carla'],
  platformAdmins: ['eva'],
}

function deliveries(type: OutboxEventType) {
  const kind = MODULES.flatMap((m) => m.notificationKinds ?? []).find((k) => k.type === type)
  if (!kind) throw new Error(`no kind for ${type}`)
  return Object.fromEntries(
    recipientsFor(kind.recipients, facts).map((recipient) => [
      recipient.userId,
      channelsFor({
        kind,
        recipient,
        pref: null,
        settings: DEFAULT_NOTIFICATION_SETTINGS,
        now: new Date('2026-11-23T10:00:00Z'),
        timeZone: 'Europe/Rome',
      }),
    ]),
  )
}

test('a confirmed destination goes to who scheduled, in the panel', () => {
  expect(deliveries('post.target_confirmed')).toEqual({ ada: ['panel'] })
})

test('a confirmed post goes to who scheduled, in the panel and on Telegram', () => {
  expect(deliveries('post.confirmed')).toEqual({ ada: ['panel', 'telegram'] })
})

test('a failed destination or one with a problem goes to who scheduled and the Managers, everywhere', () => {
  const everywhere = ['panel', 'telegram', 'email']
  expect(deliveries('post.target_failed')).toEqual({ ada: everywhere, bea: everywhere })
  expect(deliveries('post.target_problem')).toEqual({ ada: everywhere, bea: everywhere })
})

test('a post taken off goes to who scheduled and the Managers, only in the panel', () => {
  expect(deliveries('post.target_removed')).toEqual({ ada: ['panel'], bea: ['panel'] })
})

test('a late post still being tried goes to who scheduled and the Managers', () => {
  const everywhere = ['panel', 'telegram', 'email']
  expect(deliveries('post.target_delayed')).toEqual({ ada: everywhere, bea: everywhere })
})

test('a file that will not publish goes to who scheduled and the Managers, like an error', () => {
  const everywhere = ['panel', 'telegram', 'email']
  expect(deliveries('post.file_wont_publish')).toEqual({ ada: everywhere, bea: everywhere })
  const kind = MODULES.flatMap((m) => m.notificationKinds ?? []).find(
    (k) => k.type === 'post.file_wont_publish',
  )
  expect(kind?.alwaysEmail).toBe('scheduler')
})

test('a paused destination goes to the Managers, in the panel and on Telegram', () => {
  expect(deliveries('post.paused')).toEqual({ bea: ['panel', 'telegram'] })
})

test('a low Instagram quota goes to who scheduled on that account and the Managers, in the panel', () => {
  expect(deliveries('account.quota_low')).toEqual({ ada: ['panel'], bea: ['panel'] })
})

test('a token that stopped working, an account unwell and a Meta reminder go to Owner and Admin, everywhere', () => {
  const everywhere = ['panel', 'telegram', 'email']
  expect(deliveries('account.token_invalid')).toEqual({ carla: everywhere })
  expect(deliveries('account.unhealthy')).toEqual({ carla: everywhere })
  expect(deliveries('meta.reminder')).toEqual({ carla: everywhere })
})

test('a worker stopped or back goes to the platform administrators, on Telegram and by email', () => {
  expect(deliveries('system.worker_down')).toEqual({ eva: ['telegram', 'email'] })
  expect(deliveries('system.worker_up')).toEqual({ eva: ['telegram', 'email'] })
})

test('a failed backup goes to the platform administrators, everywhere', () => {
  expect(deliveries('system.backup_failed')).toEqual({ eva: ['panel', 'telegram', 'email'] })
})

test('a disk nearly full, and back to normal, goes to the platform administrators, everywhere', () => {
  expect(deliveries('system.disk_low')).toEqual({ eva: ['panel', 'telegram', 'email'] })
  expect(deliveries('system.disk_ok')).toEqual({ eva: ['panel', 'telegram', 'email'] })
})

test('files Meta cannot reach, and back, go to the platform administrators, everywhere', () => {
  expect(deliveries('system.media_host_down')).toEqual({ eva: ['panel', 'telegram', 'email'] })
  expect(deliveries('system.media_host_up')).toEqual({ eva: ['panel', 'telegram', 'email'] })
})

test('a content of the plan to prepare by tomorrow goes to who prepares it, in the panel and on Telegram', () => {
  expect(deliveries('plan.due_soon')).toEqual({ fede: ['panel', 'telegram'] })
})

test('an import in bulk done goes to who started it, in the panel only', () => {
  expect(deliveries('bulk.completed')).toEqual({ gino: ['panel'] })
})

test('what the agents scheduled goes to Owner and Admin, off until they turn it on (D-143.4)', () => {
  expect(deliveries('agent.posts_scheduled')).toEqual({ carla: [] })
  const kind = MODULES.flatMap((m) => m.notificationKinds ?? []).find(
    (k) => k.type === 'agent.posts_scheduled',
  )
  expect(kind?.recipients).toEqual(['org_admins'])
})
