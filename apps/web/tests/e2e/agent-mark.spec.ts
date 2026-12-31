import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { DESIGN_NOW, romeInstant } from './support/design-sample.ts'
import { libraryFile } from './support/media.ts'
import { assignAccount, connectedAgency, newWorkspace, send } from './support/meta.ts'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { settled } from './support/settled.ts'

// The agents' icon (spec agenti e MCP §6.4, plan 10 Task M6): a post an agent scheduled shows it in
// the calendar, in its page and in its activity, and so does its row in the Registro attività.
// Only the icon is seen (Matteo, 30/11): «con Claude» is its tooltip and what a screen reader says.
// The agent's call is written here in the database, as the MCP server's own tests prove it
// writes it.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
  await page.clock.setFixedTime(DESIGN_NOW)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const ready = (page: Page) => expect(page.locator('[data-ready]').first()).toBeVisible()
const shots = process.env.E2E_SCREENSHOTS
/** Only the icon is seen: no room for words beside it */
async function iconOnly(mark: Locator) {
  await expect(mark).toHaveAttribute('title', 'con Claude')
  expect((await mark.boundingBox())?.width ?? 0).toBeLessThan(20)
}

/** Forno Luce with two posts Claude scheduled for Olga: one on Friday 20, one already out. */
async function scheduledByClaude(page: Page) {
  const owner = await newPerson('Olga Agente', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const [ig] = await adminQuery<{ id: string }>(
    "select id from social_accounts where organization_id = $1 and platform = 'instagram'",
    [org],
  )
  await assignAccount(page.request, org, client.id, ig?.id ?? '')
  await adminQuery("update social_accounts set health = 'ok' where organization_id = $1", [org])
  const photo = await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  const create = async (caption: string) =>
    (
      (await send(page.request, 'POST', `/api/v1/orgs/${org}/workspaces/${client.id}/posts`, {
        type: 'photo',
        mediaIds: [photo],
        caption: { common: caption },
        destinations: [{ accountId: ig?.id }],
      })) as { id: string }
    ).id
  const byClaude = async (postId: string, status: string, at: string) => {
    await adminQuery(
      `update posts set status = $2, scheduled_by = created_by, scheduled_at = $3,
         agent_via = 'Claude' where id = $1`,
      [postId, status, romeInstant(at)],
    )
    await adminQuery(
      `insert into audit_log (id, organization_id, actor_id, source, action, entity, entity_id,
                              workspace_id, data)
       values ($1, $2, $3, 'mcp', 'post.scheduled', 'post', $4, $5, $6)`,
      [
        randomUUID(),
        org,
        owner.userId,
        postId,
        client.id,
        JSON.stringify({ via: 'Claude', connectionId: randomUUID() }),
      ],
    )
  }
  // scheduled for Friday 20 at 18:00; one out this morning, as the worker would leave it
  const scheduled = await create('Il pane del venerdì')
  await byClaude(scheduled, 'scheduled', '2026-11-20T18:00')
  const out = await create('Il pane del giovedì')
  await byClaude(out, 'published', '2026-11-19T08:00')
  await adminQuery(
    `update post_targets set status = 'published', generation = generation + 1,
       published_at = $2 where post_id = $1`,
    [out, romeInstant('2026-11-19T08:00')],
  )
  return { org, client, scheduled, out }
}

test("the agents' icon in the calendar, in the post and in the Registro attività", async ({
  page,
  isMobile,
}) => {
  const { org, client, scheduled, out } = await scheduledByClaude(page)

  await page.goto(`/${org}/calendario`)
  await ready(page)
  const card = page.locator(`[data-post="${scheduled}"]`).first()
  const mark = card.locator('[data-agent-mark]')
  await expect(mark).toHaveCount(1)
  await iconOnly(mark)
  // a chip of the month says it in its name; a row of the phone's list for screen readers
  if (isMobile) await expect(mark).toContainText('con Claude')
  else await expect(card).toHaveAccessibleName(/, con Claude$/)
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: `${shots}/agent-mark-calendar.png` })

  // the editor of the scheduled one: the mark beside its title (on a computer)
  await page.goto(`/${org}/spazi/${client.slug}/post/${scheduled}`)
  await ready(page)
  await iconOnly(page.locator('[data-editor-bar] [data-agent-mark]'))
  // the outcome of the one out: the mark, and who did it in its activity
  await page.goto(`/${org}/spazi/${client.slug}/post/${out}`)
  await ready(page)
  await iconOnly(page.locator('[data-agent-mark]').first())
  const line = page.locator('[data-outcome-activity] li', {
    hasText: "Olga Agente l'ha programmato",
  })
  await iconOnly(line.locator('[data-agent-mark]'))
  expect((await axe(page)).violations).toEqual([])
  if (shots) await page.screenshot({ path: `${shots}/agent-mark-post.png`, fullPage: true })

  await page.goto(`/${org}/impostazioni/registro`)
  await ready(page)
  const row = page.locator('[data-audit-row]', { has: page.locator('[data-agent-mark]') })
  await expect(row).toHaveCount(2)
  await expect(row.first()).toContainText('Olga Agente')
  await iconOnly(row.first().locator('[data-agent-mark]:visible'))
  if (shots) await page.screenshot({ path: `${shots}/agent-mark-audit.png` })
})
