import type { Clock } from '../ports/clock.js'
import type { Logger } from '../ports/logger.js'
import type { ExclusiveLock } from '../ports/media-processing.js'
import type { MediaHostProbe } from '../ports/media-host-probe.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// The web's watch over the address Meta downloads the files from (Tailscale Funnel), every
// minute next to the disk's. `system.media_host_down` once some of its public addresses are
// silent, `system.media_host_up` once all of them answer again, nothing in between.

export const MEDIA_HOST_WATCH_LOCK = 'platform.media_host_watch'
/** Rounds in a row before either is told: a restart, or one lost packet, is no outage. */
export const MEDIA_HOST_ROUNDS = 3
/** Rounds that measured nothing before the log says so: the watch sees nothing meanwhile. */
const BLIND_ROUNDS = 30
const ALARMS = ['system.media_host_down', 'system.media_host_up'] as const

export interface MediaHostWatchDeps {
  uow: UnitOfWork
  clock: Clock
  lock: ExclusiveLock
  logger: Logger
  probe: MediaHostProbe
}

export interface MediaHostWatchReport {
  outcome: 'busy' | 'unmeasured' | 'same' | 'down' | 'up'
}

/** The watch, with the rounds it has seen: one per process. */
export function createMediaHostWatch(
  deps: MediaHostWatchDeps,
): () => Promise<MediaHostWatchReport> {
  let state: 'down' | 'up' | null = null
  let rounds = 0
  let blind = 0
  return async () => {
    const addresses = await deps.probe.measure()
    if (addresses === null) {
      blind += 1
      if (blind === BLIND_ROUNDS)
        deps.logger.warn({ rounds: blind }, 'media host watch: the public resolvers do not answer')
      return { outcome: 'unmeasured' }
    }
    blind = 0
    const failing = addresses.filter((a) => !a.ok).length
    const seen = failing > 0 || addresses.length === 0 ? 'down' : 'up'
    rounds = seen === state ? rounds + 1 : 1
    state = seen
    if (rounds < MEDIA_HOST_ROUNDS) return { outcome: 'same' }
    const run = await deps.lock.tryRun(MEDIA_HOST_WATCH_LOCK, () =>
      deps.uow.runAsSystem(
        'platform: the watch over the host of the files',
        async (tx): Promise<MediaHostWatchReport> => {
          const last = await tx.outbox.latestPlatform(ALARMS)
          const told = last?.type === 'system.media_host_down' ? 'down' : 'up'
          if (told === seen) return { outcome: 'same' }
          await tx.outbox.record({
            organizationId: null,
            type: seen === 'down' ? 'system.media_host_down' : 'system.media_host_up',
            payload: { failing, total: addresses.length, at: deps.clock.now().toISOString() },
          })
          return { outcome: seen }
        },
        { routine: true },
      ),
    )
    if (!run.acquired) return { outcome: 'busy' }
    if (run.value.outcome === 'down' || run.value.outcome === 'up')
      deps.logger.warn(
        { outcome: run.value.outcome, addresses },
        'media host watch: the host of the files changed',
      )
    return run.value
  }
}
