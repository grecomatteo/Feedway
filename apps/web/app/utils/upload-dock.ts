/**
 * The uploads in the corner, as a whole (prova 0.19.0, 2.2): still going, all arrived (the dock
 * closes by itself after `DOCK_CLOSE_MS`), or some not arrived (it stays, with «Riprova»).
 */
export type DockPhase = 'empty' | 'busy' | 'clean' | 'troubled'

/** How long «N file caricati» stays in sight before the dock closes by itself. */
export const DOCK_CLOSE_MS = 6000

const NOT_DONE: readonly string[] = ['failed', 'rejected', 'error']

/** `states`: the `UploadState` of each file in the dock. */
export function dockOutcome(states: readonly string[]): {
  phase: DockPhase
  done: number
  notDone: number
} {
  const done = states.filter((s) => s === 'ready').length
  const notDone = states.filter((s) => NOT_DONE.includes(s)).length
  const phase: DockPhase =
    states.length === 0
      ? 'empty'
      : done + notDone < states.length
        ? 'busy'
        : notDone > 0
          ? 'troubled'
          : 'clean'
  return { phase, done, notDone }
}
