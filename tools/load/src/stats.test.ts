import { expect, test } from 'vitest'
import {
  READ_CONCURRENCY,
  TARGETS,
  capacityRows,
  checkLcp,
  checkPublishing,
  checkReads,
  markdownReport,
  parseDockerStats,
  peaks,
  percentile,
  rlsCost,
  summarize,
} from './stats.ts'

test('percentiles by nearest rank, whatever the order of the values', () => {
  const values = [50, 10, 40, 20, 30, 60, 70, 80, 90, 100]
  expect(percentile(values, 50)).toBe(50)
  expect(percentile(values, 95)).toBe(100)
  expect(percentile(values, 100)).toBe(100)
  expect(percentile(values, 0)).toBe(10)
  expect(percentile([7], 95)).toBe(7)
  expect(percentile([], 95)).toBeNull()
  expect(() => percentile([1], 101)).toThrow(RangeError)
  expect(summarize([3, 1, 2])).toEqual({ count: 3, p50: 2, p95: 3, max: 3 })
})

test('the publishing passes only when every destination is out within the minute', () => {
  const ok = checkPublishing({
    destinations: 3,
    delaysMs: [1_000, 30_000, 60_000],
    notPublished: {},
  })
  expect(ok).toMatchObject({ value: 60_000, limit: TARGETS.publishDelayMs, passed: true })
  expect(
    checkPublishing({ destinations: 3, delaysMs: [1_000, 2_000, 61_000], notPublished: {} }),
  ).toMatchObject({ passed: false, value: 61_000 })
  // fast, but one never went out: a failure, and the note says why
  const missing = checkPublishing({
    destinations: 3,
    delaysMs: [1_000, 2_000],
    notPublished: { failed: 1 },
  })
  expect(missing).toMatchObject({ passed: false, note: 'non pubblicate: failed 1' })
  // nothing scheduled is not a pass
  expect(checkPublishing({ destinations: 0, delaysMs: [], notPublished: {} }).passed).toBe(false)
})

test('the calendar reads pass on the p95 of each view, and fail on any error', () => {
  const serverMs = { 'mese di un cliente': [100, 200, 300], 'settimana, tutti i clienti': [600] }
  const checks = checkReads({ serverMs, failures: {} }, '50 agenzie')
  expect(checks.map((c) => [c.name, c.value, c.passed])).toEqual([
    ['50 agenzie: mese di un cliente (p95 lato server)', 300, true],
    ['50 agenzie: settimana, tutti i clienti (p95 lato server)', 600, false],
  ])
  const failing = checkReads({ serverMs: { mese: [10] }, failures: { '429': 2 } }, 'x')
  expect(failing[0]).toMatchObject({ passed: false, note: 'risposte non riuscite: 429 2' })
})

test('the target is measured at a realistic load, the heavy one only as capacity', () => {
  expect(READ_CONCURRENCY.realistic).toBe(5)
  expect(READ_CONCURRENCY.capacity).toBe(20)
  // slow at capacity is a number in the report, never a check
  expect(
    capacityRows({ serverMs: { mese: [100, 900, 700], settimana: [] }, failures: { '0': 1 } }),
  ).toEqual([
    { view: 'mese', count: 3, p50: 700, p95: 900, max: 900 },
    { view: 'settimana', count: 0, p50: null, p95: null, max: null },
  ])
})

test('LCP passes on the p75 of the runs', () => {
  const [oggi, calendario] = checkLcp({
    runsMs: { Oggi: [1_000, 1_200, 2_400, 2_600], Calendario: [3_000, 3_000, 3_000, 1_000] },
  })
  expect(oggi).toMatchObject({ value: 2_400, passed: true })
  expect(calendario).toMatchObject({ value: 3_000, passed: false })
})

test('the RLS cost is the ratio of the p95 with all the agencies to the p95 with one', () => {
  expect(
    rlsCost(
      { serverMs: { mese: [100, 100], settimana: [] }, failures: {} },
      { serverMs: { mese: [150, 150], settimana: [80] }, failures: {} },
    ),
  ).toEqual({ mese: 1.5, settimana: null })
})

test('docker stats rows become CPU and MiB, and each container keeps its peak', () => {
  expect(
    parseDockerStats({ Name: 'web', CPUPerc: '12.5%', MemUsage: '512.5MiB / 1.5GiB' }),
  ).toEqual({ name: 'web', cpuPercent: 12.5, memoryMiB: 512.5 })
  expect(parseDockerStats({ Name: 'pg', CPUPerc: '--', MemUsage: '1.5GiB / 2GiB' })).toEqual({
    name: 'pg',
    cpuPercent: 0,
    memoryMiB: 1536,
  })
  expect(
    peaks([
      { name: 'worker', cpuPercent: 10, memoryMiB: 300 },
      { name: 'web', cpuPercent: 40, memoryMiB: 200 },
      { name: 'worker', cpuPercent: 90, memoryMiB: 250 },
    ]),
  ).toEqual([
    { name: 'web', cpuPercent: 40, memoryMiB: 200 },
    { name: 'worker', cpuPercent: 90, memoryMiB: 300 },
  ])
})

test('the report lists every target with its outcome, the RLS cost and the peaks', () => {
  const text = markdownReport({
    agencies: 50,
    checks: [
      { name: 'A', value: 10, limit: 20, unit: 'ms', passed: true },
      { name: 'B', value: null, limit: 20, unit: 'ms', passed: false, note: 'nessun dato' },
    ],
    rls: { mese: 1.2 },
    capacity: {
      concurrency: 20,
      reads: { serverMs: { mese: [400, 800] }, failures: { '0': 3 } },
    },
    containers: [{ name: 'web', cpuPercent: 49.6, memoryMiB: 300.2 }],
    notes: ['Finto Graph API con tempi stimati'],
  })
  expect(text).toContain('| A | 10 ms | 20 ms | ✅ |')
  expect(text).toContain('| B (nessun dato) | — | 20 ms | ❌ |')
  expect(text).toContain('p95 con 50 agenzie')
  expect(text).toContain('| mese | 1.2× |')
  expect(text).toContain('Capacità: 20 letture in parallelo (nessun obiettivo)')
  expect(text).toContain('| mese | 2 | 400 ms | 800 ms | 800 ms |')
  expect(text).toContain('Risposte non riuscite: 0 3.')
  expect(text).toContain('| web | 50 % | 300 MiB |')
  expect(text).toContain('- Finto Graph API con tempi stimati')
})
