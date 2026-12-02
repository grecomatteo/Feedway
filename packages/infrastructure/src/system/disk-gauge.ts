import { statfs } from 'node:fs/promises'
import type { DiskGauge } from '@app/application'

/** `statfs` of a folder on the disk to watch: the space a process of the app can still use. */
export function createDiskGauge(path: string): DiskGauge {
  return {
    async measure() {
      try {
        const s = await statfs(path)
        return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize }
      } catch {
        return null
      }
    },
  }
}
