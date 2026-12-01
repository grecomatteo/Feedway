import { backupTick, recoverInterruptedRuns, type BackupDeps } from '@app/application'

/**
 * The backup service's minute (plan 11 P1): the first tick at once, then one every `everyMs`,
 * never two at the same time (a run takes minutes: the ticks in between are skipped). An error
 * goes to the log and the next tick tries again; the run's own row already says what failed.
 */
export function startBackupLoop(deps: BackupDeps, everyMs = 60_000): () => Promise<void> {
  let current: Promise<unknown> = Promise.resolve()
  let busy = false
  let stopped = false
  const tick = () => {
    if (busy || stopped) return
    busy = true
    current = backupTick(deps)
      .catch((error: unknown) => {
        deps.logger.error({ err: error }, 'backup tick failed')
      })
      .finally(() => {
        busy = false
      })
  }
  const first = recoverInterruptedRuns(deps)
    .catch((error: unknown) => {
      deps.logger.error({ err: error }, 'interrupted backup runs not closed')
    })
    .then(tick)
  current = first
  const timer = setInterval(tick, everyMs)
  return async () => {
    stopped = true
    clearInterval(timer)
    await first
    await current
  }
}
