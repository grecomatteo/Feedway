/**
 * The cookie that opens a link with a password (plan 10 P3): signed with a key of the server,
 * bound to the link and to the version of its password, so a new password closes it.
 */
export interface ShareCookies {
  /** `version`: the link's `password_version`, so a new password closes the cookie */
  sign(input: { linkId: string; version: number; expiresAt: Date }): string
  /** Whether the cookie was signed for this link and version and has not expired. */
  verify(cookie: string, input: { linkId: string; version: number }, now: Date): boolean
}
