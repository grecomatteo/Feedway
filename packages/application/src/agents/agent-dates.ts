import { calendarDay, dayAndTime } from '../mail/index.js'

// Dates as a tool gives them back (spec agenti e MCP §6): written out in the agency's zone, so
// the agent repeats them to the person without doing sums.

/** Cities whose Italian name is not the one in the zone's identifier. */
const ITALIAN_CITIES: Readonly<Record<string, string>> = {
  'Europe/Rome': 'Roma',
  'Europe/London': 'Londra',
  'Europe/Paris': 'Parigi',
  'Europe/Berlin': 'Berlino',
  'Europe/Brussels': 'Bruxelles',
  'Europe/Vienna': 'Vienna',
  'Europe/Zurich': 'Zurigo',
  'Europe/Lisbon': 'Lisbona',
  'Europe/Athens': 'Atene',
  'Europe/Moscow': 'Mosca',
  'Europe/Vatican': 'Città del Vaticano',
  'Europe/San_Marino': 'San Marino',
  'Asia/Tokyo': 'Tokyo',
}

/** «ora di Roma»: the zone as the person knows it. */
export function zoneLabel(timeZone: string): string {
  const city = ITALIAN_CITIES[timeZone] ?? timeZone.split('/').slice(1).pop()?.replace(/_/g, ' ')
  return city ? `ora di ${city}` : `ora ${timeZone}`
}

/** «venerdì 27 novembre 2026, 18:00, ora di Roma» */
export function agentDateTime(at: Date, timeZone: string): string {
  const { day, time } = dayAndTime(at, timeZone, { year: true })
  return `${day}, ${time}, ${zoneLabel(timeZone)}`
}

/** The day and the time of an instant in the zone: `2026-11-27` and `18:00`. */
export function agentLocalDateTime(
  at: Date,
  timeZone: string,
): { localDate: string; localTime: string } {
  return { localDate: calendarDay(at, timeZone), localTime: dayAndTime(at, timeZone).time }
}
