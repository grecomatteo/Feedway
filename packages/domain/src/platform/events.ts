// The events of the platform (§12.2): `organization_id` null, read only by the system scope.

export const PLATFORM_EVENT_TYPES = [
  /** no worker beat for 2 minutes; written by the web, already sent (plan 08, Scelta 10) */
  'system.worker_down',
  'system.worker_up',
  /** written by stage 11 */
  'system.backup_failed',
  /** the disk past 90%, and back under 85% (plan 11 P8), written by the web's minute watch */
  'system.disk_low',
  'system.disk_ok',
  /** some public addresses of Funnel silent, and all of them back (ADR 029), by the same watch */
  'system.media_host_down',
  'system.media_host_up',
] as const
