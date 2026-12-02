import { addDays, dayBounds, localDateOf } from '@app/domain'

// The days of «Oggi» in a zone the page names (plan 11 Task 7): the server draws them before the
// browser runs, so neither may lean on the machine's own zone.

/** Midnight of the day of `at` in the zone, `days` later. */
export function dayStart(at: Date, days: number, timeZone: string): Date {
  const day = addDays(localDateOf(at, timeZone), days)
  return dayBounds(day, day, timeZone).start
}

/** The same day, in the zone. */
export const sameDay = (a: Date, b: Date, timeZone: string) =>
  localDateOf(a, timeZone) === localDateOf(b, timeZone)
