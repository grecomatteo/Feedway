import { formatBytes, type NotificationKindRule } from '@app/domain'
import type { NotificationKind } from '../module-definition.js'
import { groupedMessage, kindKey, panelLink, type NotifiedEvent } from '../notifications/index.js'

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

type Translate = (key: string, values?: Readonly<Record<string, string>>) => string

/** The codes of a failed run the status page explains (`platformStatus.backup.reason`). */
const BACKUP_REASONS = new Set([
  'dump_failed',
  'restore_check_failed',
  'encrypt_failed',
  'write_failed',
  'library_failed',
  'interrupted',
  'unexpected',
])

/**
 * The values of a line, so the alarm says the same sentence as the row of Piattaforma → Stato:
 * the disk's share and free space (plan 11 P8), and why the backup failed (prova della 0.17.0);
 * and how many addresses of Funnel are silent.
 */
function lineValues(event: NotifiedEvent, t: Translate): Record<string, string> {
  const p = event.payload
  if (event.type === 'system.backup_failed') {
    if (p['reason'] === 'missing') return { reason: t(kindKey(event.type, 'missing')) }
    const code = typeof p['errorCode'] === 'string' ? p['errorCode'] : ''
    return {
      reason: t(`platformStatus.backup.reason.${BACKUP_REASONS.has(code) ? code : 'unexpected'}`),
    }
  }
  if (event.type === 'system.media_host_down') {
    const failing = num(p['failing'])
    const total = num(p['total'])
    // every address silent may also be our own node: another first check
    const reason = failing < total ? 'some' : 'all'
    const values = { failing: String(failing), total: String(total) }
    return { reason: t(kindKey(event.type, reason), values) }
  }
  if (event.type !== 'system.disk_low' && event.type !== 'system.disk_ok') return {}
  return {
    used: String(num(p['usedPercent'])),
    free: formatBytes(num(p['freeBytes'])),
    total: formatBytes(num(p['totalBytes'])),
  }
}

/** A kind of the platform (§12.2): a fixed sentence, and the page Piattaforma → Stato. */
export const platformKind = (rule: NotificationKindRule): NotificationKind => ({
  ...rule,
  message: (ctx, events) =>
    Promise.resolve(
      groupedMessage({
        t: ctx.t,
        type: rule.type,
        level: rule.level,
        one: events.length === 1 && events[0] ? lineValues(events[0], ctx.t) : {},
        lines: events.map((e) => ctx.t(kindKey(rule.type, 'line'), lineValues(e, ctx.t))),
        context: null,
        link: {
          label: ctx.t('notify.open.platform'),
          url: panelLink(ctx, 'piattaforma', 'stato'),
        },
      }),
    ),
})
