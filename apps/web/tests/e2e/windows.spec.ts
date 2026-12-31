import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { designSample } from './support/design-sample.ts'
import { ownAddress } from './support/people.ts'

// DESIGN.md «Regole per tipo di elemento», 5: every window ends the same way. «Annulla» as text,
// then the one action that confirms, both at the end of the bar; the ✕ is always there and Esc
// or a click outside closes it.

test.use({ baseURL: process.env.E2E_BASE_URL })

const press = (name: string | RegExp) => (page: Page) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first()
    .click()
const fromMenu = (item: string | RegExp) => async (page: Page) => {
  await page
    .getByRole('button', { name: /^Azioni per/ })
    .first()
    .click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('every window ends with «Annulla» and one action, and Esc or a click outside closes it', async ({
  page,
}) => {
  test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  test.setTimeout(120_000)
  await ownAddress(page)
  const s = await designSample(page, randomUUID().slice(0, 8))
  const client = `/${s.org}/spazi/${s.clients['Forno Luce']?.slug ?? ''}`

  const windows: { path: string; open: (page: Page) => Promise<void>; danger?: boolean }[] = [
    { path: `/${s.org}/spazi`, open: press('Nuovo cliente') },
    { path: `/${s.org}/spazi`, open: fromMenu(/^Rinomina/) },
    { path: `/${s.org}/spazi`, open: fromMenu(/^Archivia/), danger: true },
    { path: `/${s.org}/utenti`, open: press('Invita') },
    { path: client, open: press('Aggiungi profilo') },
    { path: client, open: fromMenu(/^Togli/), danger: true },
    { path: `${client}/contenuti`, open: press('Nuova etichetta') },
    { path: `${client}/contenuti`, open: press('Nuovo modello') },
    { path: `${client}/contenuti`, open: press('Nuovo gruppo') },
    { path: `${client}/contenuti`, open: fromMenu(/^Elimina/), danger: true },
    { path: '/account/sicurezza', open: press('Cambia') },
    { path: '/account/sicurezza', open: press('Nuovi codici') },
    { path: '/account/dispositivi', open: press('Esci da tutti i dispositivi'), danger: true },
    { path: '/account/agenti', open: press('Nuovo token') },
  ]
  for (const [i, w] of windows.entries()) {
    await page.goto(w.path)
    await w.open(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const title = `${w.path} · ${(await dialog.getByRole('heading').first().textContent()) ?? ''}`
    const actions = dialog.locator('[data-slot="footer"]').getByRole('button')
    await expect(actions, title).toHaveCount(2)
    await expect(actions.first(), title).toHaveText('Annulla')
    // the confirm is the filled one, with no icon: red when what it does cannot be undone
    const confirm = actions.last()
    await expect(confirm.locator('svg, .iconify'), title).toHaveCount(0)
    const filled = await confirm.evaluate(
      (el, token) => {
        const probe = document.createElement('span')
        probe.style.color = `var(${token})`
        document.body.append(probe)
        const colour = getComputedStyle(probe).color
        probe.remove()
        return getComputedStyle(el).backgroundColor === colour
      },
      w.danger ? '--app-danger' : '--app-brand',
    )
    expect(filled, title).toBe(true)
    await expect(dialog.getByRole('button', { name: 'Chiudi' }), title).toBeVisible()
    // both ways out, one window each
    if (i % 2 === 0) await page.keyboard.press('Escape')
    else await page.mouse.click(5, 5)
    await expect(dialog, title).toBeHidden()
  }
})
