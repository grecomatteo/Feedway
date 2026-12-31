import { CANCELLED_IN_PANEL_KEY } from '@app/domain'
import type { PublishingTargetRecord } from '../../ports/publishing.js'

// What a round of the worker notes in `post_targets.verification` before anything is published,
// until the next round writes it:
// - «Riprova» from `failed` starts the destination again at once (plan 07, Scelta 1): the 15
//   minutes of D-77 (b) count from the «Riprova», not from the post's time, which stays for the
//   history; after `uncertain_not_found` the platform decides what of the old round is kept
//   (`idsAfterNotFound`, review R2).
// - Past the 15 minutes nothing goes on (D-118, Matteo after the 0.13.0 test): only a file still
//   being processed, by Feedway or by Meta, since a preparation started in time (`processing`);
//   then only the 60 minutes of `isPastLatestStart` still hold.
// - `otherHost`: Meta could not reach the pictures at their first address, so this step gives the
//   other one (Cloudflare and Funnel, ADR 029).
// - `filesHeld`: Meta could not reach the files, so the destination goes on past the 15 and the
//   60 minutes, until it is out or the day of `UNREACHABLE_LATENESS_MINUTES` ends; `delayTold`:
//   the people know.
// - `maybeFile`: how many times in a row the platform gave an error that is either the files' host
//   down or the file itself, while the host answered (0.21.3, observation 1); it stays while the
//   next container is being processed, which says nothing of the file.

type Verification = Pick<PublishingTargetRecord, 'verification'>

const fieldsOf = (target: Verification): Record<string, unknown> => {
  const v = target.verification
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {}
}

const dateOf = (raw: unknown): Date | null => {
  const at = typeof raw === 'string' ? new Date(raw) : null
  return at && Number.isFinite(at.getTime()) ? at : null
}

export const retryMark = (at: Date, afterNotFound = false) => ({
  retriedAt: at.toISOString(),
  ...(afterNotFound ? { afterNotFound: true } : {}),
})

/** A person's «Annulla»: a save of the post on its way leaves the account out (review M1). */
export const CANCELLED_IN_PANEL = { [CANCELLED_IN_PANEL_KEY]: true }

export const retriedAtOf = (target: Verification): Date | null =>
  dateOf(fieldsOf(target)['retriedAt'])

/** The «Riprova» came after an uncertain call never found on the account. */
export const retriedAfterNotFound = (target: Verification): boolean =>
  fieldsOf(target)['afterNotFound'] === true

/** The preparation, started in time, is waiting for a file being processed (D-118). */
export const processingOf = (target: Verification): boolean =>
  fieldsOf(target)['processing'] === true

/** The notes with (or without) the wait for a file being processed; the others stay. */
export const withProcessing = (
  target: Verification,
  processing: boolean,
): Record<string, unknown> => {
  const fields = { ...fieldsOf(target) }
  delete fields['processing']
  return processing ? { ...fields, processing: true } : fields
}

/** The step gives Meta the second address of the pictures. */
export const onOtherHost = (target: Verification): boolean => fieldsOf(target)['otherHost'] === true

/** The notes with (or without) the second address of the pictures; the others stay. */
export const withOtherHost = (target: Verification, other: boolean): Record<string, unknown> => {
  const fields = { ...fieldsOf(target) }
  delete fields['otherHost']
  return other ? { ...fields, otherHost: true } : fields
}

/** The destination is waiting because Meta could not reach its files. */
export const filesHeldOf = (target: Verification): boolean => fieldsOf(target)['filesHeld'] === true

export const delayToldOf = (target: Verification): boolean => fieldsOf(target)['delayTold'] === true

/** The notes of a destination held by its files, on this address of the pictures. */
export const withFilesHeld = (
  target: Verification,
  o: { otherHost: boolean; told: boolean },
): Record<string, unknown> => ({
  ...withOtherHost(target, o.otherHost),
  filesHeld: true,
  ...(o.told ? { delayTold: true } : {}),
})

/**
 * The notes once the files were reached in time: the usual limits count again. `delayTold` stays:
 * nobody is told twice.
 */
export const withoutFilesHeld = (target: Verification): Record<string, unknown> => {
  const fields = { ...fieldsOf(target) }
  delete fields['filesHeld']
  return fields
}

/** Errors that may be the file's fault, in a row, while the files' host answered. */
export const maybeFileOf = (target: Verification): number => {
  const n = fieldsOf(target)['maybeFile']
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
}

/** The notes with that count (0: none); the others stay. */
export const withMaybeFile = (target: Verification, n: number): Record<string, unknown> => {
  const fields = { ...fieldsOf(target) }
  delete fields['maybeFile']
  return n === 0 ? fields : { ...fields, maybeFile: n }
}
