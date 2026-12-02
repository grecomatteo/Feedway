// The load test's numbers (plan 11 Task 6): percentiles, the targets of the spec (§6.4, scelta 8
// of the plan) and the summary for the job. No I/O here, so the unit tests cover all of it.

/** The value under which `p` per cent of the values fall (nearest rank); null without values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  if (p < 0 || p > 100) throw new RangeError(`percentile out of range: ${String(p)}`)
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1] ?? null
}

export interface Summary {
  count: number
  p50: number | null
  p95: number | null
  max: number | null
}

export function summarize(values: readonly number[]): Summary {
  return {
    count: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: percentile(values, 100),
  }
}

/** The targets: a value at or under its limit passes. */
export const TARGETS = {
  /** every destination of the 200 posts published within a minute of their time (p100) */
  publishDelayMs: 60_000,
  /** a month or a week of the calendar, server side (p95) */
  calendarServerMs: 500,
  /** «Oggi» and «Calendario» on a slow phone (p75 of the runs) */
  lcpMs: 2_500,
} as const

/**
 * Calendar reads kept going at once, without pauses. The target is measured at the realistic
 * load (a few people of an agency at the same time); the heavy one shows what the VPS's half
 * CPU can take and is only reported (Matteo, 2/12, D-148 D).
 */
export const READ_CONCURRENCY = { realistic: 5, capacity: 20 } as const

export interface Check {
  name: string
  /** what is measured, in the unit of `limit` */
  value: number | null
  limit: number
  unit: 'ms'
  passed: boolean
  /** why it failed when the value is not the reason (destinations never published, errors) */
  note?: string
}

export interface PublishingResult {
  /** destinations of the peak minute */
  destinations: number
  /** delay of each published destination, from its time to `published` */
  delaysMs: number[]
  /** destinations not published when the wait ended, by status */
  notPublished: Record<string, number>
}

export interface ReadsResult {
  /** server time of each answered request, by view */
  serverMs: Record<string, number[]>
  /** requests that did not answer 200, by status (0: no answer) */
  failures: Record<string, number>
}

export interface LcpResult {
  /** LCP of each run, by page */
  runsMs: Record<string, number[]>
}

export function checkPublishing(r: PublishingResult): Check {
  const missing = sumCounts(r.notPublished)
  const value = percentile(r.delaysMs, 100)
  const passed =
    r.destinations > 0 &&
    missing === 0 &&
    r.delaysMs.length === r.destinations &&
    value !== null &&
    value <= TARGETS.publishDelayMs
  return {
    name: `Pubblicazione di ${String(r.destinations)} destinazioni nello stesso minuto (p100)`,
    value,
    limit: TARGETS.publishDelayMs,
    unit: 'ms',
    passed,
    ...(missing > 0 && { note: `non pubblicate: ${describeCounts(r.notPublished)}` }),
  }
}

export function checkReads(r: ReadsResult, label: string): Check[] {
  const failed = sumCounts(r.failures)
  return Object.entries(r.serverMs).map(([view, values]) => {
    const value = percentile(values, 95)
    return {
      name: `${label}: ${view} (p95 lato server)`,
      value,
      limit: TARGETS.calendarServerMs,
      unit: 'ms',
      passed: failed === 0 && value !== null && value <= TARGETS.calendarServerMs,
      ...(failed > 0 && { note: `risposte non riuscite: ${describeCounts(r.failures)}` }),
    }
  })
}

export interface CapacityRow {
  view: string
  count: number
  p50: number | null
  p95: number | null
  max: number | null
}

/** The reads at capacity, by view: numbers for the report, no target. */
export function capacityRows(r: ReadsResult): CapacityRow[] {
  return Object.entries(r.serverMs).map(([view, values]) => ({ view, ...summarize(values) }))
}

export function checkLcp(r: LcpResult): Check[] {
  return Object.entries(r.runsMs).map(([page, values]) => {
    const value = percentile(values, 75)
    return {
      name: `LCP di «${page}» su telefono lento (p75 di ${String(values.length)} prove)`,
      value,
      limit: TARGETS.lcpMs,
      unit: 'ms',
      passed: value !== null && value <= TARGETS.lcpMs,
    }
  })
}

/** How much slower the same reads are with all the agencies than with one (1 = the same). */
export function rlsCost(one: ReadsResult, all: ReadsResult): Record<string, number | null> {
  return Object.fromEntries(
    Object.keys(all.serverMs).map((view) => {
      const before = percentile(one.serverMs[view] ?? [], 95)
      const after = percentile(all.serverMs[view] ?? [], 95)
      return [
        view,
        before === null || after === null || before === 0
          ? null
          : Math.round((after / before) * 100) / 100,
      ]
    }),
  )
}

function sumCounts(counts: Record<string, number>): number {
  return Object.values(counts).reduce((a, b) => a + b, 0)
}

function describeCounts(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([k, n]) => `${k} ${String(n)}`)
    .join(', ')
}

const ms = (value: number | null) => (value === null ? '—' : `${String(Math.round(value))} ms`)

export interface ContainerPeak {
  name: string
  cpuPercent: number
  memoryMiB: number
}

/** The job summary: the targets first, then the RLS cost and the containers' peaks. */
export function markdownReport(report: {
  agencies: number
  checks: Check[]
  rls: Record<string, number | null>
  capacity?: { concurrency: number; reads: ReadsResult }
  containers: ContainerPeak[]
  notes: string[]
}): string {
  const capacity = report.capacity
  const capacityFailed = capacity === undefined ? 0 : sumCounts(capacity.reads.failures)
  const lines = [
    '## Prova di carico',
    '',
    '| Obiettivo | Misurato | Limite | Esito |',
    '|---|---|---|---|',
    ...report.checks.map(
      (c) =>
        `| ${c.name}${c.note === undefined ? '' : ` (${c.note})`} | ${ms(c.value)} | ${ms(c.limit)} | ${c.passed ? '✅' : '❌'} |`,
    ),
    '',
    `### Costo della RLS (p95 con ${String(report.agencies)} agenzie ÷ p95 con 1)`,
    '',
    '| Vista | Rapporto |',
    '|---|---|',
    ...Object.entries(report.rls).map(
      ([view, ratio]) => `| ${view} | ${ratio === null ? '—' : `${String(ratio)}×`} |`,
    ),
    ...(capacity === undefined
      ? []
      : [
          '',
          `### Capacità: ${String(capacity.concurrency)} letture in parallelo (nessun obiettivo)`,
          '',
          '| Vista | Letture | p50 | p95 | Massimo |',
          '|---|---|---|---|---|',
          ...capacityRows(capacity.reads).map(
            (r) =>
              `| ${r.view} | ${String(r.count)} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.max)} |`,
          ),
          ...(capacityFailed > 0
            ? ['', `Risposte non riuscite: ${describeCounts(capacity.reads.failures)}.`]
            : []),
        ]),
    '',
    '### Picchi dei container',
    '',
    ...(report.containers.length === 0
      ? ['Non misurati (nessun progetto Docker).']
      : ['| Container | CPU | Memoria |', '|---|---|---|']),
    ...report.containers.map(
      (c) =>
        `| ${c.name} | ${String(Math.round(c.cpuPercent))} % | ${String(Math.round(c.memoryMiB))} MiB |`,
    ),
  ]
  if (report.notes.length > 0) lines.push('', ...report.notes.map((n) => `- ${n}`))
  return `${lines.join('\n')}\n`
}

/** `docker stats` writes «12.34%» and «512.3MiB / 1GiB»: the CPU and the memory used, in MiB. */
export function parseDockerStats(row: { Name: string; CPUPerc: string; MemUsage: string }): {
  name: string
  cpuPercent: number
  memoryMiB: number
} {
  const cpu = Number.parseFloat(row.CPUPerc.replace('%', ''))
  const used = /^\s*([\d.]+)\s*([KMG]i?B|B)/i.exec(row.MemUsage)
  const factor: Record<string, number> = {
    B: 1 / (1024 * 1024),
    KIB: 1 / 1024,
    KB: 1 / 1024,
    MIB: 1,
    MB: 1,
    GIB: 1024,
    GB: 1024,
  }
  const memory = used === null ? 0 : Number(used[1]) * (factor[(used[2] ?? 'B').toUpperCase()] ?? 0)
  return { name: row.Name, cpuPercent: Number.isNaN(cpu) ? 0 : cpu, memoryMiB: memory }
}

/** The highest CPU and memory of each container over the samples. */
export function peaks(samples: readonly ContainerPeak[]): ContainerPeak[] {
  const byName = new Map<string, ContainerPeak>()
  for (const s of samples) {
    const seen = byName.get(s.name)
    byName.set(s.name, {
      name: s.name,
      cpuPercent: Math.max(seen?.cpuPercent ?? 0, s.cpuPercent),
      memoryMiB: Math.max(seen?.memoryMiB ?? 0, s.memoryMiB),
    })
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}
