// The hour written in two boxes «HH : MM» on a 24-hour clock (review 1/12, DESIGN.md «Campi e
// liste»). What each keystroke does to a box, kept out of the component so it can be tested:
// hours stop at 23 and minutes at 59, a first digit that cannot start two digits is padded at
// once («3» is 03), and the arrows step hours by 1 and minutes by 5, going round the clock.

const pad = (n: number) => String(n).padStart(2, '0')
const digits = (raw: string) => raw.replace(/\D/g, '').slice(0, 2)

export interface Typed {
  /** what the box shows now */
  value: string
  /** the box is full: the cursor moves on (to the minutes, or out of the field) */
  done: boolean
}

function typed(raw: string, max: number): Typed {
  const v = digits(raw)
  // no two-digit value of the box starts with this digit: it is the whole value
  const firstAlone = v.length === 1 && Number(v) > Math.floor(max / 10)
  if (firstAlone || v.length === 2) return { value: pad(Math.min(max, Number(v))), done: true }
  return { value: v, done: false }
}

/** The hours box after a keystroke: «2» waits for a second digit, «3» is 03, «29» is 23. */
export const typeHours = (raw: string): Typed => typed(raw, 23)

/** The minutes box after a keystroke: «5» waits, «7» is 07, «75» is 59. */
export const typeMinutes = (raw: string): Typed => typed(raw, 59)

/** The hours one up or down, round the clock (23 → 00); an empty box counts as 00. */
export function stepHours(hours: string, by: number): string {
  return pad((((Number(hours || 0) + by) % 24) + 24) % 24)
}

/** The minutes on the next or the previous multiple of 5, round the hour (55 → 00). */
export function stepMinutes(minutes: string, by: number): string {
  const m = Number(minutes || 0)
  // from 07 up is 10 and down is 05: the arrows land on the quarter-hour grid people expect
  const next = by > 0 ? Math.floor(m / 5) * 5 + 5 : Math.ceil(m / 5) * 5 - 5
  return pad(((next % 60) + 60) % 60)
}

/**
 * The time the two boxes make when the field is left: «HH:MM», or '' when both are empty and
 * the field may be empty. Null when both are empty and it may not: the field keeps its time.
 */
export function joinTime(hours: string, minutes: string, mayBeEmpty: boolean): string | null {
  if (hours === '' && minutes === '') return mayBeEmpty ? '' : null
  const h = Math.min(23, Number(hours || 0))
  const m = Math.min(59, Number(minutes || 0))
  return `${pad(h)}:${pad(m)}`
}
