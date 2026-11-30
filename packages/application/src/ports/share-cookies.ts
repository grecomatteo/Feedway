/**
 * The cookie that opens a link with a password (plan 10 P3): signed with a key of the server,
 * bound to the link and to the version of its password, so a new password closes it.
 */
export interface ShareCookies {
  sign(input: { linkId: string; passwordVersion: number; expiresAt: Date }): string
  /** Whether the cookie was signed for this link and password and has not expired. */
  verify(cookie: string, input: { linkId: string; passwordVersion: number }, now: Date): boolean
}
