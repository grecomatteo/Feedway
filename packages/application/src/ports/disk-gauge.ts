import type { DiskUsage } from '@app/domain'

/**
 * The disk the web sees (plan 11 Task 5): the media volume, where uploads, conversions and the
 * library live. null when it cannot be measured (the watch then says nothing).
 */
export interface DiskGauge {
  measure(): Promise<DiskUsage | null>
}
