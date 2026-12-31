import type { NotificationItem, NotificationKindName, NotificationLevel } from '@app/contracts'
import { formatRelative, formatTime } from './format-date.ts'

// The notification centre's small rules (plan 08 Task 6), apart from the components so they are
// tested on their own. The icons are named in full: the icon bundle finds them by scanning.

/**
 * The kinds and levels of the contract, in its order, for the filters of «Notifiche». Copied
 * because the page does not import the contract's zod enums (zod in the page's code trips its
 * CSP): a test keeps them equal.
 */
export const NOTIFICATION_KINDS: readonly NotificationKindName[] = [
  'post.target_confirmed',
  'post.confirmed',
  'post.target_failed',
  'post.target_problem',
  'post.target_removed',
  'post.target_delayed',
  'post.paused',
  'post.file_wont_publish',
  'account.quota_low',
  'account.token_invalid',
  'account.unhealthy',
  'meta.reminder',
  'system.worker_down',
  'system.worker_up',
  'system.backup_failed',
  'system.disk_low',
  'system.disk_ok',
  'system.media_host_down',
  'system.media_host_up',
  'plan.due_soon',
  'bulk.completed',
  'agent.posts_scheduled',
]
export const NOTIFICATION_LEVELS: readonly NotificationLevel[] = [
  'info',
  'success',
  'warning',
  'error',
  'critical',
  'security',
]

const ICONS: Record<NotificationKindName, string> = {
  'post.target_confirmed': 'i-lucide-circle-check',
  'post.confirmed': 'i-lucide-circle-check',
  'post.target_failed': 'i-lucide-circle-x',
  'post.target_problem': 'i-lucide-circle-alert',
  'post.target_removed': 'i-lucide-circle-slash',
  'post.target_delayed': 'i-lucide-clock-alert',
  'post.paused': 'i-lucide-circle-pause',
  'post.file_wont_publish': 'i-lucide-file-x',
  'account.quota_low': 'i-lucide-gauge',
  'account.token_invalid': 'i-lucide-unplug',
  'account.unhealthy': 'i-lucide-plug-zap',
  'meta.reminder': 'i-lucide-calendar-clock',
  'system.worker_down': 'i-lucide-server-off',
  'system.worker_up': 'i-lucide-server',
  'system.backup_failed': 'i-lucide-database-backup',
  'system.disk_low': 'i-lucide-hard-drive',
  'system.disk_ok': 'i-lucide-hard-drive',
  'system.media_host_down': 'i-lucide-cloud-off',
  'system.media_host_up': 'i-lucide-cloud',
  'plan.due_soon': 'i-lucide-calendar-check',
  'bulk.completed': 'i-lucide-calendar-plus',
  'agent.posts_scheduled': 'i-lucide-bot',
}

export const notificationIcon = (kind: NotificationKindName) => ICONS[kind]

/** The key of a kind in it.json: `post.target_failed` → `post_target_failed`. */
export const kindKey = (kind: NotificationKindName) => kind.replace('.', '_')

/**
 * The family of a kind in the person's «Notifiche» (review 1/12, n. 10): what it is about, not the
 * module that writes it. The platform's own (worker, backup) only reach its administrators.
 */
export type NotificationFamily = 'publishing' | 'plan' | 'connections' | 'agents' | 'platform'
export const NOTIFICATION_FAMILIES: readonly NotificationFamily[] = [
  'publishing',
  'plan',
  'connections',
  'agents',
  'platform',
]
export function notificationFamily(kind: NotificationKindName): NotificationFamily {
  if (kind.startsWith('post.')) return 'publishing'
  if (kind.startsWith('plan.') || kind.startsWith('bulk.')) return 'plan'
  if (kind.startsWith('agent.')) return 'agents'
  if (kind.startsWith('system.')) return 'platform'
  return 'connections'
}

/** «9:31» today, then «ieri», «lun 16 nov», «3 nov» (screen 05). */
export function notificationTime(
  at: string,
  options: { timeZone?: string | null; now?: Date } = {},
): string {
  const day = formatRelative(at, { ...options, time: false })
  return day === 'oggi' ? formatTime(at, options) : day
}

/**
 * What happened outside the panel, one phrase per channel: «Email mandata», «Telegram non
 * collegato». The panel's delivery is the row itself and is not said.
 */
export function deliveryLines(
  item: Pick<NotificationItem, 'deliveries'>,
  t: (key: string) => string,
): string[] {
  return item.deliveries.flatMap((d) => {
    if (d.channel === 'panel') return []
    if (d.status === 'skipped') return d.error ? [d.error] : []
    const said = t(`notifications.delivery.${d.channel}.${d.status}`)
    return [d.status === 'failed' && d.error ? `${said}: ${d.error}` : said]
  })
}
