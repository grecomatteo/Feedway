// The client's link (spec §11.10, plan 10 Task 4): a read-only view of one client's calendar,
// opened by a token. Only the token's SHA-256 is stored (P4): with about 190 bits of chance a
// slow hash adds nothing and the lookup goes by index.

/** 32 base62 characters, about 190 bits. */
export const SHARE_TOKEN_LENGTH = 32
/** Active links of one client at most (Scelta 3). */
export const SHARE_LINKS_PER_WORKSPACE = 20
export const SHARE_LABEL_MAX_LENGTH = 60
export const SHARE_PASSWORD_MIN_LENGTH = 8
export const SHARE_PASSWORD_MAX_LENGTH = 128
/** «Solo i prossimi N giorni» (Scelta 3). */
export const SHARE_NEXT_DAYS = [30, 60, 90] as const
export type ShareNextDays = (typeof SHARE_NEXT_DAYS)[number]

/** What the client sees besides the posts' day, time and type (Scelta 3). */
export interface ShareLinkOptions {
  /** the text of the post */
  caption: boolean
  /** thumbnails and the video of a post */
  previews: boolean
  /** the posts already out, with their links */
  published: boolean
  /** the contents of the editorial plan not yet scheduled («In preparazione») */
  plan: boolean
  /** only the next N days from today; null: the months of Scelta 5 */
  nextDays: ShareNextDays | null
}

export const DEFAULT_SHARE_LINK_OPTIONS: Readonly<ShareLinkOptions> = Object.freeze({
  caption: true,
  previews: true,
  published: true,
  plan: true,
  nextDays: null,
})

const FLAGS = ['caption', 'previews', 'published', 'plan'] as const
const isNextDays = (value: unknown): value is ShareNextDays | null =>
  value === null || (SHARE_NEXT_DAYS as readonly unknown[]).includes(value)

/**
 * The options of a request over `base` (the defaults for a new link, the stored ones for a
 * change): an option not named keeps its value; an unknown one, or a value out of the list, is
 * refused with its name.
 */
export function checkShareLinkOptions(
  input: Readonly<Record<string, unknown>>,
  base: Readonly<ShareLinkOptions> = DEFAULT_SHARE_LINK_OPTIONS,
): { ok: true; value: ShareLinkOptions } | { ok: false; field: string } {
  const value: ShareLinkOptions = { ...base }
  for (const [key, raw] of Object.entries(input)) {
    if ((FLAGS as readonly string[]).includes(key)) {
      if (typeof raw !== 'boolean') return { ok: false, field: key }
      value[key as (typeof FLAGS)[number]] = raw
    } else if (key === 'nextDays') {
      if (!isNextDays(raw)) return { ok: false, field: key }
      value.nextDays = raw
    } else return { ok: false, field: key }
  }
  return { ok: true, value }
}

/**
 * The options as the database holds them, field by field: what is missing, unknown or of the
 * wrong kind falls back to the default, so an old row never shows more than it should.
 */
export function readShareLinkOptions(stored: unknown): ShareLinkOptions {
  const raw =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
  const value: ShareLinkOptions = { ...DEFAULT_SHARE_LINK_OPTIONS }
  for (const key of FLAGS) if (typeof raw[key] === 'boolean') value[key] = raw[key]
  if (isNextDays(raw.nextDays)) value.nextDays = raw.nextDays
  return value
}

export type ShareLinkState = 'active' | 'revoked' | 'expired'

/** A revoked link stays revoked; one with an expiry is expired from that instant on. */
export function shareLinkState(
  link: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date,
): ShareLinkState {
  if (link.revokedAt !== null) return 'revoked'
  if (link.expiresAt !== null && link.expiresAt.getTime() <= now.getTime()) return 'expired'
  return 'active'
}

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
/** 4 × 62: a byte at or above it would make the first characters likelier, so it is skipped. */
const UNBIASED_BELOW = 248

/** A new token from the random bytes of the port, without the bias of a plain modulo. */
export function newShareToken(randomBytes: (n: number) => Uint8Array): string {
  let token = ''
  while (token.length < SHARE_TOKEN_LENGTH) {
    for (const byte of randomBytes(SHARE_TOKEN_LENGTH)) {
      if (byte >= UNBIASED_BELOW) continue
      token += BASE62.charAt(byte % 62)
      if (token.length === SHARE_TOKEN_LENGTH) break
    }
  }
  return token
}

const TOKEN = new RegExp(`^[A-Za-z0-9]{${String(SHARE_TOKEN_LENGTH)}}$`)

/**
 * Whether a string has the form of a token. Not a gate before the lookup: the public host looks
 * up every token, so a malformed one answers in the same time as an unknown one.
 */
export const isShareToken = (value: string): boolean => TOKEN.test(value)

/** The link's name, for the agency only («Per Marco»): spaces folded, 1 to 60 characters. */
export function checkShareLabel(raw: string): { ok: true; value: string } | { ok: false } {
  // control characters, tabs and new lines included, become one space
  const value = raw.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()
  if (value.length < 1 || value.length > SHARE_LABEL_MAX_LENGTH) return { ok: false }
  return { ok: true, value }
}

export const checkSharePassword = (raw: string): boolean =>
  raw.length >= SHARE_PASSWORD_MIN_LENGTH && raw.length <= SHARE_PASSWORD_MAX_LENGTH
