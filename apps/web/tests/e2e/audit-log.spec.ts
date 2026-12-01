import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'

// The activity log on a narrow computer (prova 0.16.0, nota 13): with the side bars, four
// columns squeezed «Cosa» to one word per line. Under 1280 px each entry is one line instead,
// and the agents' entries say what happened, not their code.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

test('at 800 px an entry reads on one line, the agents’ ones in words', async ({ page }) => {
  const owner = await newPerson('Olga Owner', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const [agency] = await adminQuery<{ id: string }>(
    'select id from organizations where slug = $1',
    [org],
  )
  await adminQuery(
    `insert into audit_log (id, organization_id, actor_id, source, action, entity, data)
     values ($1, $2, $3, 'panel', 'agent.connected', 'agent_connection', '{"client":"Claude"}')`,
    [randomUUID(), agency?.id, owner.userId],
  )
  await page.setViewportSize({ width: 800, height: 700 })
  await page.goto(`/${org}/impostazioni/registro`)
  const row = page.locator('[data-audit-row]').filter({ hasText: 'ha collegato un agente' })
  await expect(row).toBeVisible()
  await expect(page.getByText('agent.connected')).toHaveCount(0)
  // the name, the action and, under them, when: two short lines
  expect((await row.boundingBox())?.height ?? 0).toBeLessThan(80)
})
