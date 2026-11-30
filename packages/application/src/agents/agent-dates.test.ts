import { expect, test } from 'vitest'
import { agentDateTime, zoneLabel } from './agent-dates.js'

test('an instant written out in the agency’s zone, as the agent repeats it to the person', () => {
  const at = new Date('2026-11-27T17:00:00Z')
  expect(agentDateTime(at, 'Europe/Rome')).toBe('venerdì 27 novembre 2026, 18:00, ora di Roma')
  expect(agentDateTime(at, 'America/New_York')).toBe(
    'venerdì 27 novembre 2026, 12:00, ora di New York',
  )
})

test('the zone by its city, in Italian where the name differs', () => {
  expect(zoneLabel('Europe/Rome')).toBe('ora di Roma')
  expect(zoneLabel('Europe/London')).toBe('ora di Londra')
  expect(zoneLabel('America/Argentina/Buenos_Aires')).toBe('ora di Buenos Aires')
  expect(zoneLabel('UTC')).toBe('ora UTC')
})
