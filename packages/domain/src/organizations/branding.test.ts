import { expect, test } from 'vitest'
import { contrastRatio } from '../color/contrast.js'
import {
  BRAND_MIN_CONTRAST,
  BRAND_ON_COLORS,
  BRAND_PALETTE,
  DEFAULT_BRAND_COLOR,
  EMAIL_FOOTER_MAX_LENGTH,
  logoUrl,
  normalizeEmailFooter,
  onColorFor,
  parseBrandColor,
} from './branding.js'

test('the logo is served from the panel, named by the hash of its file', () => {
  expect(logoUrl('forno-luce', 'org/0190/logo/ab12')).toBe(
    '/api/v1/orgs/forno-luce/logo/256?v=ab12',
  )
  expect(logoUrl('forno-luce', null)).toBeNull()
})

test('a colour is read as #rrggbb, in lower case, with or without the hash', () => {
  expect(parseBrandColor('#FF762E')).toBe('#ff762e')
  expect(parseBrandColor(' 1565c0 ')).toBe('#1565c0')
  expect(parseBrandColor('#abc')).toBe('#aabbcc')
})

test.each(['', 'red', '#12345', '#1234567', '#gg0000', 'rgb(0,0,0)'])(
  '%j is not a colour',
  (raw) => {
    expect(() => parseBrandColor(raw)).toThrow(
      expect.objectContaining({ code: 'VALIDATION', details: { field: 'primaryColor' } }),
    )
  },
)

test('a dark blue takes white text, Feedway’s orange the charcoal', () => {
  expect(onColorFor('#1a237e')).toBe('light')
  expect(onColorFor('#ff762e')).toBe('dark')
  expect(BRAND_ON_COLORS.light).toBe('#ffffff')
  expect(BRAND_ON_COLORS.dark).toBe('#242321')
})

test('a pale yellow or a mid grey is refused: neither text reaches 4.5:1 on it', () => {
  // the yellow is fine with the charcoal, the white disappears on it: what is refused is a
  // colour where both fail
  expect(onColorFor('#fff59d')).toBe('dark')
  for (const hex of ['#808080', '#7a7a7a'])
    expect(() => onColorFor(hex)).toThrow(
      expect.objectContaining({ code: 'BRAND_COLOR_LOW_CONTRAST' }),
    )
})

test('every colour of the palette is distinct and readable with its text', () => {
  expect(BRAND_PALETTE).toHaveLength(12)
  expect(new Set(BRAND_PALETTE.map((c) => c.id)).size).toBe(12)
  expect(new Set(BRAND_PALETTE.map((c) => c.hex)).size).toBe(12)
  for (const { hex } of BRAND_PALETTE) {
    expect(parseBrandColor(hex)).toBe(hex)
    const on = BRAND_ON_COLORS[onColorFor(hex)]
    expect(contrastRatio(hex, on), hex).toBeGreaterThanOrEqual(BRAND_MIN_CONTRAST)
  }
  expect(BRAND_PALETTE[0].hex).toBe(DEFAULT_BRAND_COLOR)
})

test('the footer stays plain text: lines trimmed, blank lines folded, nothing hidden', () => {
  expect(normalizeEmailFooter('  Agenzia Rossi  \r\n\r\n\r\n\nVia Roma 1  ')).toBe(
    'Agenzia Rossi\n\nVia Roma 1',
  )
  // markup is kept as the characters it is: the email escapes it
  expect(normalizeEmailFooter('<b>Ciao</b> <a href="x">')).toBe('<b>Ciao</b> <a href="x">')
  // control and direction characters go
  expect(normalizeEmailFooter('A\u0007B\u202eC\tD')).toBe('ABC D')
  expect(normalizeEmailFooter('   \n \n')).toBeNull()
  expect(normalizeEmailFooter(null)).toBeNull()
})

test('the footer is at most 300 characters', () => {
  expect(normalizeEmailFooter('é'.repeat(EMAIL_FOOTER_MAX_LENGTH))).toHaveLength(300)
  expect(() => normalizeEmailFooter('a'.repeat(EMAIL_FOOTER_MAX_LENGTH + 1))).toThrow(
    expect.objectContaining({ code: 'VALIDATION', details: { field: 'emailFooter' } }),
  )
})
