import { formatBytes, type NotificationKindRule } from '@app/domain'
import type { NotificationKind } from '../module-definition.js'
import { groupedMessage, kindKey, panelLink, type NotifiedEvent } from '../notifications/index.js'

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/**
 * The values of a line: the disk's share and free space (plan 11 P8), so the alarm says the same
 * sentence as the row of Piattaforma → Stato.
 */
function lineValues(event: NotifiedEvent): Record<string, string> {
  if (event.type !== 'system.disk_low' && event.type !== 'system.disk_ok') return {}
  const p = event.payload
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
        one: events.length === 1 && events[0] ? lineValues(events[0]) : {},
        lines: events.map((e) => ctx.t(kindKey(rule.type, 'line'), lineValues(e))),
        context: null,
        link: {
          label: ctx.t('notify.open.platform'),
          url: panelLink(ctx, 'piattaforma', 'stato'),
        },
      }),
    ),
})
