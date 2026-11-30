import { contrastRatio } from '../color/contrast.js'
import { DomainError } from '../errors.js'

/** As the profile photo: the web processes it with sharp; the worker reads only the files made. */
export const LOGO_MAX_BYTES = 5 * 1024 * 1024
/** A logo is often a wide word mark: only its shortest side has a floor. */
export const LOGO_MIN_SIDE = 16

/**
 * The 256 px logo of the agency, in the panel (never on the public host), with the hash of the
 * file so a new logo is never served from a cache. The slug never changes.
 */
export function logoUrl(slug: string, logoKey: string | null): string | null {
  if (logoKey === null) return null
  const hash = logoKey.split('/').at(-1) ?? ''
  return `/api/v1/orgs/${encodeURIComponent(slug)}/logo/256?v=${encodeURIComponent(hash)}`
}

/** WCAG AA for normal text: the agency's colour must carry its text at least this well. */
export const BRAND_MIN_CONTRAST = 4.5

/** The text on the agency's colour: white or Feedway's charcoal (brand kit). */
export const BRAND_ON_COLORS = { light: '#ffffff', dark: '#242321' } as const
export type BrandOnColor = keyof typeof BRAND_ON_COLORS

/** Feedway's orange: the colour of an agency that has not chosen one (plan 10, choice 7). */
export const DEFAULT_BRAND_COLOR = '#ff762e'

/**
 * Twelve colours to pick from, each checked by a test against its text. The names are the
 * panel's (`brand.palette.<id>`); the first is Feedway's orange.
 */
export const BRAND_PALETTE = [
  { id: 'orange', hex: '#ff762e' },
  { id: 'red', hex: '#c62828' },
  { id: 'magenta', hex: '#ad1457' },
  { id: 'purple', hex: '#6a1b9a' },
  { id: 'indigo', hex: '#3949ab' },
  { id: 'blue', hex: '#1565c0' },
  { id: 'sky', hex: '#4fc3f7' },
  { id: 'teal', hex: '#00796b' },
  { id: 'green', hex: '#2e7d32' },
  { id: 'lime', hex: '#9ccc65' },
  { id: 'yellow', hex: '#fbc02d' },
  { id: 'brown', hex: '#6d4c41' },
] as const

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i

/** `#rrggbb` in lower case, from `#rrggbb`, `rrggbb` or `#rgb`; VALIDATION otherwise. */
export function parseBrandColor(raw: string): string {
  const m = HEX.exec(raw.trim())
  const digits = m?.[1]?.toLowerCase()
  if (!digits)
    throw new DomainError('VALIDATION', 'Scrivi il colore come #rrggbb', { field: 'primaryColor' })
  const six = digits.length === 3 ? digits.replace(/./g, (d) => d + d) : digits
  return `#${six}`
}

/**
 * White or charcoal text on the colour, whichever reads better; BRAND_COLOR_LOW_CONTRAST when
 * neither reaches 4.5:1 (a mid tone), so no email, link or print of the agency is unreadable.
 */
export function onColorFor(hex: string): BrandOnColor {
  const color = parseBrandColor(hex)
  const light = contrastRatio(color, BRAND_ON_COLORS.light)
  const dark = contrastRatio(color, BRAND_ON_COLORS.dark)
  if (Math.max(light, dark) < BRAND_MIN_CONTRAST)
    throw new DomainError(
      'BRAND_COLOR_LOW_CONTRAST',
      'Su questo colore né il testo bianco né quello scuro si leggono bene',
      { field: 'primaryColor' },
    )
  return light >= dark ? 'light' : 'dark'
}

export const EMAIL_FOOTER_MAX_LENGTH = 300

// C0 and C1 controls but the newline and the tab, and the characters that turn text around
// (bidi embeddings, overrides and isolates) or hide it (zero-width ones)
const HIDDEN =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/**
 * The footer of the agency's emails as stored: plain text (markup stays characters, the email
 * escapes it), hidden characters removed, tabs as spaces, each line trimmed, blank lines folded
 * into one; null when nothing is left. VALIDATION over 300 characters.
 */
export function normalizeEmailFooter(raw: string | null): string | null {
  if (raw === null) return null
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .replace(HIDDEN, '')
    .replace(/\t/g, ' ')
    .split('\n')
    .map((line) => line.trim())
  const text = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text === '') return null
  if (Array.from(text).length > EMAIL_FOOTER_MAX_LENGTH)
    throw new DomainError(
      'VALIDATION',
      `Il piè delle email può avere al massimo ${String(EMAIL_FOOTER_MAX_LENGTH)} caratteri`,
      { field: 'emailFooter' },
    )
  return text
}
