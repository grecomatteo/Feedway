// The charts of the statistics (plan 12b, Task S3) as SVG text, from the numbers alone: the same
// in the panel, in the report and in the client's link (Review Focus 1). No HTML comes in: every label is escaped. Colours are CSS variables
// (--chart-1, --chart-2, --chart-grid, --chart-text), so the same SVG follows the theme in the
// panel and stays light on paper. Rules: skill dataviz (2 px lines, hairline grid, end label,
// one axis, legend from two series up).

export interface Series {
  name: string
  values: (number | null)[]
  /** 1 or 2: the slot of the palette, fixed to the entity, never to its rank */
  slot: 1 | 2
}

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

/** 1.234 · 12.345: every digit, with the thousands' point even under 10.000 (CLDR leaves it out). */
export function full(n: number): string {
  return n.toLocaleString('it-IT', { useGrouping: 'always', maximumFractionDigits: 0 })
}

/** 1.234 · 12,9K · 1,2 Mln: the Italian way, compact from 10.000 */
export function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000)
    return `${(n / 1_000_000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} Mln`
  if (Math.abs(n) >= 10_000)
    return `${(n / 1_000).toLocaleString('it-IT', { maximumFractionDigits: 1 })}K`
  return full(n)
}

/** A change written for a person: «+18%», «−4%», «+312». The minus is the typographic one. */
export function signed(value: number, kind: 'percent' | 'count'): string {
  const body = kind === 'percent' ? `${full(Math.abs(value))}%` : compact(Math.abs(value))
  return value > 0 ? `+${body}` : value < 0 ? `−${body}` : body
}

/** A change of the statistics: `previous` is the number before, too small for a percentage. */
export interface ChangeOf {
  kind: 'percent' | 'count' | 'previous'
  value: number
}

/** The change as the panel, the report and the link write it: «+18%», «+312», «prima: 5». */
export function changeLabel(c: ChangeOf): string {
  return c.kind === 'previous' ? `prima: ${full(c.value)}` : signed(c.value, c.kind)
}

/** Up (green), down (grey) or neither: the number before has no arrow. */
export function trendOf(c: ChangeOf): 'up' | 'down' | null {
  if (c.kind === 'previous' || c.value === 0) return null
  return c.value > 0 ? 'up' : 'down'
}

/** Clean ticks from 0 (or from near the minimum when `fromMin`) to above the maximum. */
function ticks(min: number, max: number, count = 4): number[] {
  const span = Math.max(1, max - min)
  const raw = span / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  // whole numbers only: the counts of the statistics are
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw)
  const lo = Math.floor(min / step) * step
  const out: number[] = []
  for (let v = lo; v <= max + step * 0.999; v += step) out.push(Math.round(v))
  return out
}

export interface LineOptions {
  title: string
  labels: string[]
  series: Series[]
  width: number
  height: number
  /** the y axis starts near the minimum (followers), not at 0 */
  fromMin?: boolean
  /** how many x labels at most */
  xLabels?: number
}

export interface LineModel {
  width: number
  height: number
  title: string
  /** the horizontal lines of the grid, with their value */
  grid: { y: number; label: string }[]
  left: number
  right: number
  /** the days written under the chart */
  xLabels: { x: number; label: string }[]
  series: {
    name: string
    slot: 1 | 2
    points: string
    /** the shade under a single line */
    area: string | null
    /** the last value, written at the end of the line */
    end: { x: number; y: number; label: string } | null
  }[]
  /** the x of each day, for the pointer */
  xs: number[]
  /** the y of each value of each series (null: no number that day) */
  ys: (number | null)[][]
}

const r1 = (v: number) => Math.round(v * 10) / 10
/** a number written into the SVG */
const txt = (v: number) => String(v)

/**
 * A line chart's geometry: one or two series on one axis, the last value written at the end.
 * The panel draws it with Vue (no HTML from a string), the report with `lineChart`.
 */
export function lineModel(o: LineOptions): LineModel {
  const left = 44
  const right = 64
  const top = 12
  const bottom = 26
  const w = o.width - left - right
  const h = o.height - top - bottom
  const all = o.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  if (all.length === 0) all.push(0)
  const max = Math.max(...all, o.fromMin ? -Infinity : 1)
  const min = o.fromMin ? Math.min(...all) : Math.min(0, ...all)
  // near the minimum, never under 0: the counts are not negative (prova 0.21.0, 8)
  const lowest = o.fromMin ? Math.max(Math.min(0, min), min - Math.max(1, (max - min) * 0.15)) : min
  const t = ticks(lowest, Math.max(max, lowest + 1))
  const y0 = t[0] ?? 0
  const y1 = t.at(-1) ?? 1
  const n = o.labels.length
  const x = (i: number) => left + (n <= 1 ? w / 2 : (i / (n - 1)) * w)
  const y = (v: number) => top + h - ((v - y0) / (y1 - y0 || 1)) * h
  const every = Math.max(1, Math.ceil(n / (o.xLabels ?? 6)))
  // every `every` days and always the last; a regular label too near the last one gives way
  const xLabels = o.labels.flatMap((label, i) =>
    i === n - 1 || (i % every === 0 && n - 1 - i >= every * 0.6) ? [{ x: r1(x(i)), label }] : [],
  )
  return {
    width: o.width,
    height: o.height,
    title: o.title,
    left,
    right: left + w,
    grid: t.map((v) => ({ y: r1(y(v)), label: compact(v) })),
    xLabels,
    xs: o.labels.map((_, i) => r1(x(i))),
    ys: o.series.map((s) => s.values.map((v) => (v === null ? null : r1(y(v))))),
    series: o.series.map((s) => {
      const pts = s.values.flatMap((v, i) =>
        v === null ? [] : [`${txt(r1(x(i)))},${txt(r1(y(v)))}`],
      )
      const lastI = s.values.findLastIndex((v) => v !== null)
      const firstI = s.values.findIndex((v) => v !== null)
      const last = lastI < 0 ? null : (s.values[lastI] ?? null)
      return {
        name: s.name,
        slot: s.slot,
        points: pts.join(' '),
        area:
          o.series.length === 1 && pts.length > 1
            ? `${txt(r1(x(firstI)))},${txt(r1(y(y0)))} ${pts.join(' ')} ${txt(r1(x(lastI)))},${txt(r1(y(y0)))}`
            : null,
        end: last === null ? null : { x: r1(x(lastI)), y: r1(y(last)), label: compact(last) },
      }
    }),
  }
}

/** A line chart as SVG text (the report, the client's link): every text is escaped. */
export function lineChart(o: LineOptions): string {
  const m = lineModel(o)
  const grid = m.grid
    .map(
      (g) =>
        `<line x1="${txt(m.left)}" x2="${txt(m.right)}" y1="${txt(g.y)}" y2="${txt(g.y)}" stroke="var(--chart-grid)" stroke-width="1"/>` +
        `<text x="${txt(m.left - 8)}" y="${txt(r1(g.y + 4))}" text-anchor="end" class="tick">${esc(g.label)}</text>`,
    )
    .join('')
  const xl = m.xLabels
    .map(
      (l) =>
        `<text x="${txt(l.x)}" y="${txt(m.height - 6)}" text-anchor="middle" class="tick">${esc(l.label)}</text>`,
    )
    .join('')
  const lines = m.series
    .map((s) =>
      s.end === null
        ? ''
        : (s.area
            ? `<polygon points="${s.area}" fill="var(--chart-${txt(s.slot)})" opacity="0.1"/>`
            : '') +
          `<polyline points="${s.points}" fill="none" stroke="var(--chart-${txt(s.slot)})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
          `<circle cx="${txt(s.end.x)}" cy="${txt(s.end.y)}" r="4" fill="var(--chart-${txt(s.slot)})" stroke="var(--chart-surface)" stroke-width="2"/>` +
          `<text x="${txt(r1(s.end.x + 9))}" y="${txt(r1(s.end.y + 4))}" class="end">${esc(s.end.label)}</text>`,
    )
    .join('')
  return `<svg viewBox="0 0 ${txt(m.width)} ${txt(m.height)}" width="${txt(m.width)}" height="${txt(m.height)}" role="img" aria-label="${esc(m.title)}" class="fw-chart" data-chart>${grid}${xl}${lines}</svg>`
}
