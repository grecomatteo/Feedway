import { expect, test } from 'vitest'
import type { Tx } from '../ports/tx.js'
import { platformKind } from './notification-messages.js'

// The platform's alarms open Piattaforma → Stato, and the disk's say the share and the space
// left, the same sentence as the page's row (plan 11 P8).

const t = (key: string, values: Readonly<Record<string, string>> = {}) =>
  `${key}${Object.keys(values).length ? JSON.stringify(values) : ''}`

const ctx = {
  tx: {} as Tx,
  organizationId: null,
  userId: 'u',
  t,
  panelUrl: new URL('https://feedway.example/'),
  timeZone: 'Europe/Rome',
}
const event = (
  type:
    'system.disk_low' | 'system.worker_down' | 'system.backup_failed' | 'system.media_host_down',
  payload = {},
) => ({
  eventId: 'e',
  type,
  payload,
  workspaceId: null,
  createdAt: new Date(),
})

test('the disk alarm names the share used and the space left', async () => {
  const kind = platformKind({
    type: 'system.disk_low',
    level: 'critical',
    recipients: ['platform_admins'],
    defaultChannels: ['panel'],
  })
  const m = await kind.message(ctx, [
    event('system.disk_low', { usedPercent: 92, freeBytes: 6.4e9, totalBytes: 80e9 }),
  ])
  const values = { used: '92', free: '6,4 GB', total: '80 GB' }
  expect(m?.title).toBe(`notify.kinds.system_disk_low.one${JSON.stringify(values)}`)
  expect(m?.lines).toEqual([`notify.kinds.system_disk_low.line${JSON.stringify(values)}`])
  expect(m?.link?.url).toBe('https://feedway.example/piattaforma/stato')
})

test('every alarm of the platform opens the status page', async () => {
  const kind = platformKind({
    type: 'system.worker_down',
    level: 'critical',
    recipients: ['platform_admins'],
    defaultChannels: ['telegram'],
  })
  const m = await kind.message(ctx, [event('system.worker_down')])
  expect(m?.title).toBe('notify.kinds.system_worker_down.one')
  expect(m?.link).toEqual({
    label: 'notify.open.platform',
    url: 'https://feedway.example/piattaforma/stato',
  })
})

test('the backup alarm says why, as the row of the status page does', async () => {
  const kind = platformKind({
    type: 'system.backup_failed',
    level: 'critical',
    recipients: ['platform_admins'],
    defaultChannels: ['telegram'],
  })
  const m = await kind.message(ctx, [
    event('system.backup_failed', { reason: 'failed', runId: 'r', errorCode: 'write_failed' }),
    event('system.backup_failed', { reason: 'failed', runId: 'r', errorCode: null }),
    event('system.backup_failed', { reason: 'missing', lastOkAt: null, day: '2026-12-03' }),
  ])
  const line = (reason: string) =>
    `notify.kinds.system_backup_failed.line${JSON.stringify({ reason })}`
  expect(m?.lines).toEqual([
    line('platformStatus.backup.reason.write_failed'),
    line('platformStatus.backup.reason.unexpected'),
    line('notify.kinds.system_backup_failed.missing'),
  ])
})

test('the alarm of the files says whether some or all the addresses are silent', async () => {
  const kind = platformKind({
    type: 'system.media_host_down',
    level: 'critical',
    recipients: ['platform_admins'],
    defaultChannels: ['panel'],
  })
  const m = await kind.message(ctx, [
    event('system.media_host_down', { failing: 2, total: 3 }),
    event('system.media_host_down', { failing: 3, total: 3 }),
    // the name leads nowhere
    event('system.media_host_down', { failing: 0, total: 0 }),
  ])
  const line = (key: string, failing: string, total: string) =>
    `notify.kinds.system_media_host_down.line${JSON.stringify({
      reason: `notify.kinds.system_media_host_down.${key}${JSON.stringify({ failing, total })}`,
    })}`
  expect(m?.lines).toEqual([line('some', '2', '3'), line('all', '3', '3'), line('all', '0', '0')])
})
