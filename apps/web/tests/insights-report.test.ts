import { describe, expect, test } from 'vitest'
import { packPages } from '../server/utils/insights-report.js'

// The report's pages (plan 12b, S4): the blocks packed by their height, a title never alone at
// the bottom of a page (review of the 0.19.0, 2.3.3: «I post migliori» stayed last on a page,
// its posts on the next).

describe('the pages of the report', () => {
  const block = (name: string, mm: number, keepWithNext = false) => ({
    html: name,
    mm,
    ...(keepWithNext ? { keepWithNext: true as const } : {}),
  })

  test('a block that does not fit starts the next page', () => {
    const pages = packPages([block('a', 120), block('b', 100), block('c', 60)])
    expect(pages.map((p) => p.map((b) => b.html))).toEqual([['a', 'b'], ['c']])
  })

  test('a title whose next block does not fit after it goes with it', () => {
    const pages = packPages([block('a', 200), block('title', 14, true), block('post', 30)])
    expect(pages.map((p) => p.map((b) => b.html))).toEqual([['a'], ['title', 'post']])
  })

  test('a title that fits with its next block stays', () => {
    const pages = packPages([block('a', 150), block('title', 14, true), block('post', 30)])
    expect(pages.map((p) => p.map((b) => b.html))).toEqual([['a', 'title', 'post']])
  })
})
