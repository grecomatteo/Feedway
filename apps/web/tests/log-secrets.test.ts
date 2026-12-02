import { expect, test } from 'vitest'
import { findSecretsInLog } from './e2e/log-secrets.ts'

// The scanner of the E2E run's log (plan 11 Task 9): a log seeded with every kind of secret
// must fail it, and the log lines the server really writes must not.

const KEY = 'q8Vb1yT0m2Zl5sXc3Rn7Jd4Wf6Hg9Ka0Pe2Lu5Oi8Yt1='

const seeded = [
  '{"msg":"request","headers":{"cookie":"__Host-session=abcdefgh.ijklmnop"}}',
  '{"msg":"response","set-cookie":["__Host-two-factor=x"]}',
  `{"msg":"created","value":"fwp_${'a'.repeat(43)}"}`,
  '{"msg":"call","authorization":"Bearer eyJhbGciOiJIUzI1NiJ9.e30.x"}',
  'AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ',
  '{"msg":"fetch","url":"https://graph.example/me?access_token=EAAB1234567890"}',
  '{"msg":"mail","link":"http://localhost/attiva/Zx9cV8bN7mQ6wE5rT4yU3iO2"}',
  '{"msg":"mail","link":"http://localhost/reset-password/Zx9cV8bN7mQ6wE5r"}',
  '{"msg":"request","path":"/m/abcdefghijklmnopqrstuvwxyz012345.jpg"}',
  '{"msg":"body","body":{"password":"cavallo-batteria-graffetta-lago"}}',
  `{"msg":"config","value":"${KEY}"}`,
].join('\n')

test('every kind of secret in a seeded log is found, by line, without its value', () => {
  const findings = findSecretsInLog(seeded, [KEY])
  expect(new Set(findings.map((f) => f.line))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))
  expect(findings.map((f) => f.rule)).toContain('known secret')
  expect(JSON.stringify(findings)).not.toContain('cavallo')
})

test('what the server writes after redaction passes', () => {
  const clean = [
    '{"level":30,"service":"web","msg":"request","method":"GET","path":"/m/…","status":200}',
    '{"msg":"request","path":"/attiva/[REDACTED]","status":302}',
    '{"msg":"fetch","url":"https://graph.example/me?access_token=[REDACTED]"}',
    '{"msg":"call","authorization":"Bearer [REDACTED]"}',
    '{"msg":"body","body":{"password":"[REDACTED]","token":"[REDACTED]"}}',
    '{"msg":"request","path":"/api/v1/orgs/…/posts","status":201}',
    '{"msg":"cookie cleared","name":"__Host-session=;"}',
    'Listening on http://127.0.0.1:3000',
  ].join('\n')
  expect(findSecretsInLog(clean, [KEY])).toEqual([])
})
