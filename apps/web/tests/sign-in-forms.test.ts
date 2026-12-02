import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// The pages reached before signing in render their forms on the server. A submit before the page
// is hydrated is the browser's own: without `method="post"` it is a GET, and the email, the
// password or the code end up in the address (history, proxy logs). The weekly ZAP scan found it
// (plan 11 Task 6).

const PAGES = [
  'accedi/index.vue',
  'accedi/password-dimenticata.vue',
  'accedi/secondo-fattore.vue',
  'accedi/verifica.vue',
  'reimposta.vue',
  'attiva/[token].vue',
]

test.each(PAGES)('every form of %s is sent with POST', (page) => {
  const code = readFileSync(new URL(`../app/pages/${page}`, import.meta.url), 'utf8')
  const forms = [...code.matchAll(/<form\b[^>]*>/g)].map(([tag]) => tag)
  expect(forms.length).toBeGreaterThan(0)
  for (const tag of forms) expect(tag).toMatch(/\smethod="post"/)
})
