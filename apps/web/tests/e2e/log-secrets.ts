/**
 * What must never be in a log line (spec §15, plan 11 Task 9): the global teardown of the E2E
 * run looks for it in everything the server wrote, and fails the run on a match. Each finding
 * names the rule and where it was, never the value.
 */
const RULES: { name: string; pattern: RegExp }[] = [
  { name: 'session cookie', pattern: /__Host-[a-z-]+=(?!\[REDACTED\]|;|"|\s|$)/i },
  { name: 'set-cookie header', pattern: /"set-cookie"\s*:\s*(?!"\[REDACTED\]")["[]/i },
  { name: 'API token', pattern: /fwp_[A-Za-z0-9_-]{20,}/ },
  { name: 'bearer value', pattern: /\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/ },
  { name: 'age private key', pattern: /AGE-SECRET-KEY-1[0-9A-Z]{20,}/ },
  { name: 'token parameter', pattern: /[a-z0-9_]*token(?:=|%3D)(?!\[REDACTED\])[^&\s"']{8,}/i },
  {
    name: 'activation link',
    pattern: /\/(?:attiva|api\/v1\/links)\/(?!\[REDACTED\]|…)[^/?#\s"']{8,}/,
  },
  { name: 'reset link', pattern: /\/reset-password\/+(?!\[REDACTED\]|…)[^?#\s"']{8,}/i },
  { name: 'public link', pattern: /\/(?:m|share|carica)\/(?!…)[A-Za-z0-9_-]{20,}/ },
  {
    name: 'secret field',
    pattern:
      /"(?:password|newPassword|currentPassword|secret|clientSecret|accessToken|refreshToken|token|backupCodes?|totpCode)"\s*:\s*"(?!\[REDACTED\]")[^"]+"/,
  },
]

export interface LogFinding {
  rule: string
  line: number
}

/** The lines that carry a secret, by rule; `known` are values of this run (keys, passwords). */
export function findSecretsInLog(log: string, known: readonly string[] = []): LogFinding[] {
  const values = known.filter((v) => v.length >= 8)
  const findings: LogFinding[] = []
  log.split('\n').forEach((text, index) => {
    for (const { name, pattern } of RULES)
      if (pattern.test(text)) findings.push({ rule: name, line: index + 1 })
    if (values.some((v) => text.includes(v)))
      findings.push({ rule: 'known secret', line: index + 1 })
  })
  return findings
}
