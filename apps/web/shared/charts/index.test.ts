import { describe, expect, test } from 'vitest'
import { changeLabel, compact, full, lineChart, signed, trendOf } from './index'

describe('the numbers', () => {
  test('the thousands point even under 10.000, compact above', () => {
    expect(full(5214)).toBe('5.214')
    expect(full(312)).toBe('312')
    expect(compact(48120)).toBe('48,1K')
    expect(compact(1_250_000)).toBe('1,3 Mln')
  })

  test('a change with its sign; a fall with the typographic minus', () => {
    expect(signed(18, 'percent')).toBe('+18%')
    expect(signed(-4, 'percent')).toBe('−4%')
    expect(signed(312, 'count')).toBe('+312')
    expect(signed(0, 'count')).toBe('0')
  })

  // review of the 0.19.0, 2.2.6: «prima: 5» instead of +41.600%
  test('a change from a small number is the number before, without a direction', () => {
    expect(changeLabel({ kind: 'previous', value: 5 })).toBe('prima: 5')
    expect(changeLabel({ kind: 'previous', value: 0 })).toBe('prima: 0')
    expect(trendOf({ kind: 'previous', value: 5 })).toBeNull()
    expect(changeLabel({ kind: 'percent', value: 18 })).toBe('+18%')
    expect(trendOf({ kind: 'percent', value: 18 })).toBe('up')
    expect(trendOf({ kind: 'count', value: -3 })).toBe('down')
    expect(trendOf({ kind: 'count', value: 0 })).toBeNull()
  })
})

describe('the line chart', () => {
  const base = { labels: ['1 nov', '2 nov', '3 nov'], width: 400, height: 200 }

  test('an SVG with its title, one line per series and the last value written', () => {
    const svg = lineChart({
      ...base,
      title: 'Follower',
      series: [{ name: 'Follower', values: [10, 12, 15], slot: 1 }],
    })
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('aria-label="Follower"')
    expect(svg.match(/<polyline/g)).toHaveLength(1)
    expect(svg).toContain('>15</text>')
  })

  test('the labels and the title are escaped', () => {
    const svg = lineChart({
      ...base,
      labels: ['<b>', '"x"', "a'b&"],
      title: '<script>alert(1)</script>',
      series: [{ name: 'x', values: [1, 2, 3], slot: 1 }],
    })
    expect(svg).not.toContain('<script>')
    expect(svg).not.toContain('<b>')
    expect(svg).toContain('&lt;script&gt;')
    expect(svg).toContain('a&#39;b&amp;')
  })

  test('days without a number leave a gap, a series without any draws nothing', () => {
    const svg = lineChart({
      ...base,
      title: 'x',
      series: [
        { name: 'a', values: [null, 4, null], slot: 1 },
        { name: 'b', values: [null, null, null], slot: 2 },
      ],
    })
    expect(svg.match(/<polyline/g)).toHaveLength(1)
    expect(svg).not.toContain('NaN')
  })

  test('nothing at all still draws the axis', () => {
    const svg = lineChart({ ...base, title: 'x', series: [{ name: 'a', values: [], slot: 1 }] })
    expect(svg).not.toContain('NaN')
    expect(svg).not.toContain('Infinity')
  })
})

// prova 0.21.0, 8: an account with 0 followers drew its axis from −1
describe('the axis of the followers', () => {
  const axis = (values: number[]) =>
    [
      ...lineChart({
        title: 'Follower',
        labels: values.map((_, i) => String(i + 1)),
        series: [{ name: 'Follower', values, slot: 1 }],
        fromMin: true,
        width: 318,
        height: 170,
        xLabels: 3,
      }).matchAll(/text-anchor="end" class="tick">([^<]*)</g),
    ].map((m) => m[1])

  test('never under 0 with no followers, and still two lines', () => {
    const ticks = axis([0, 0, 0])
    expect(ticks.some((t) => t?.startsWith('−') || t?.startsWith('-'))).toBe(false)
    expect(ticks.length).toBeGreaterThanOrEqual(2)
  })

  test('near the minimum when there are some', () => {
    expect(axis([5200, 5214, 5230])[0]).not.toBe('0')
  })
})
