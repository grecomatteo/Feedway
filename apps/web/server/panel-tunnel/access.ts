import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

/**
 * Cloudflare Access in front of the panel (ADR 029, D-149 point 13): every request that comes
 * through the tunnel carries the token Access signed for this application, in
 * `Cf-Access-Jwt-Assertion`. Checked here as well, so a mistake in the Access settings (a rule
 * «Everyone», a path left out, the application deleted) never opens the panel: without a token
 * signed by the team's keys, for this application's tag, not expired, the answer is 403.
 */
export interface PanelAccess {
  /** `https://<team>.cloudflareaccess.com` */
  issuer: string
  /** The application's tag (AUD) */
  audience: string
}

export type AccessCheck = (token: string | undefined) => Promise<boolean>

/** Where Access publishes the team's keys; they rotate every six weeks, the old one stays a while. */
export function accessKeysUrl(issuer: string): URL {
  return new URL('/cdn-cgi/access/certs', issuer)
}

export function createAccessCheck(
  access: PanelAccess,
  options: { keys?: JWTVerifyGetKey; cooldownMs?: number } = {},
): AccessCheck {
  // jose fetches the keys again when a token names one it does not know (at most every 30 s)
  const getKey =
    options.keys ??
    createRemoteJWKSet(accessKeysUrl(access.issuer), {
      timeoutDuration: 5_000,
      cooldownDuration: options.cooldownMs ?? 30_000,
      cacheMaxAge: 10 * 60_000,
    })
  return async (token) => {
    if (token === undefined || token === '' || token.length > 8_192) return false
    try {
      await jwtVerify(token, getKey, {
        issuer: access.issuer,
        audience: access.audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'iat'],
        clockTolerance: 30,
      })
      return true
    } catch {
      return false
    }
  }
}
