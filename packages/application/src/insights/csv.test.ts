import { describe, expect, test } from 'vitest'
import { csvNumber, csvText } from './csv.js'

// The cells of the CSV (plan 12b, S4): a text a spreadsheet would run is written as text, the
// numbers stay numbers, negative ones too.

describe('the CSV cells', () => {
  test.each(['=HYPERLINK("x")', '+1', '-2+3', '@SUM(A1)', '\tx', '\rx', '\nx'])(
    'text %j gets an apostrophe in front',
    (value) => {
      expect(csvText(value).startsWith(`"'`)).toBe(true)
    },
  )

  test('a plain text is only quoted, its quotes doubled', () => {
    expect(csvText('Forno "Luce"')).toBe('"Forno ""Luce"""')
  })

  test('numbers stay numbers, negative ones included; nothing when Meta gave none', () => {
    expect(csvNumber(-12)).toBe('-12')
    expect(csvNumber(0)).toBe('0')
    expect(csvNumber(1234)).toBe('1234')
    expect(csvNumber(null)).toBe('')
    expect(csvNumber(Number.NaN)).toBe('')
  })
})
