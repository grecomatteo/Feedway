import { platformKind } from './notification-messages.js'
import type { ModuleDefinition } from '../module-definition.js'

export const platformModule: ModuleDefinition = {
  name: 'platform',
  permissions: [
    'platform.organizations.manage',
    'platform.users.manage',
    'platform.integrations.manage',
  ],
  queues: ['system.selftest'],
  // §12.2 and plan 08, Scelta 10: the web sends the worker's two, with the platform's bot
  notificationKinds: [
    platformKind({
      type: 'system.worker_down',
      level: 'critical',
      recipients: ['platform_admins'],
      defaultChannels: ['telegram', 'email'],
    }),
    platformKind({
      type: 'system.worker_up',
      level: 'success',
      recipients: ['platform_admins'],
      defaultChannels: ['telegram', 'email'],
    }),
    platformKind({
      type: 'system.backup_failed',
      level: 'critical',
      recipients: ['platform_admins'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    // plan 11 P8: the disk past 90%, and back under 85%
    platformKind({
      type: 'system.disk_low',
      level: 'critical',
      recipients: ['platform_admins'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    platformKind({
      type: 'system.disk_ok',
      level: 'success',
      recipients: ['platform_admins'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    // the addresses Meta downloads the files from (Tailscale Funnel, ADR 029)
    platformKind({
      type: 'system.media_host_down',
      level: 'critical',
      recipients: ['platform_admins'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    platformKind({
      type: 'system.media_host_up',
      level: 'success',
      recipients: ['platform_admins'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
  ],
}
