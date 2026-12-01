import { expect, test, type Locator } from '@playwright/test'
import { newWorkspace } from './support/meta.ts'
import { newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { expectTime } from './support/time-field.ts'

// The written hour (review 1/12, DESIGN.md «Campi e liste»), on the plan's form, where the hour
// may also stay empty («Senza ora»): two boxes «HH : MM», hours up to 23 and minutes up to 59,
// the cursor that moves on to the minutes, the arrows, a paste, the ✕ and what the field keeps
// when it is left.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

/** Pastes `text` in a box the way the clipboard does, without the system clipboard. */
async function paste(box: Locator, text: string) {
  await box.evaluate((el, value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
  }, text)
}

test('the hour is written in two boxes', async ({ page, isMobile }) => {
  const owner = await newPerson('Matteo Greco', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  await page.goto(`/${org}/piano?spazio=${client.slug}`)
  // next month: every day of it can take a content
  await page.getByRole('link', { name: 'Mese successivo' }).click()
  const add = page
    .locator(isMobile ? '[data-plan-list] [data-plan-add]' : '[data-plan-grid] [data-plan-add]')
    .last()
  await add.click()
  const form = page.getByRole('dialog', { name: 'Aggiungi al piano' })
  const field = form.getByRole('group', { name: 'Ora' })
  const hours = field.getByRole('textbox', { name: 'Ora, ore' })
  const minutes = field.getByRole('textbox', { name: 'Ora, minuti' })

  // the form starts from the client's usual hour; the ✕ empties it, and an empty field says
  // what that means
  await expectTime(field, /^\d\d:\d\d$/)
  await field.getByRole('button', { name: 'Ora: Senza ora' }).click()
  await expectTime(field, '')
  await expect(field).toContainText('Senza ora')

  // «1», «8» fills the hours and the cursor goes on to the minutes
  await hours.click()
  await page.keyboard.type('18')
  await expect(minutes).toBeFocused()
  await page.keyboard.type('07')
  await expectTime(field, '18:07')

  // hours stop at 23 and minutes at 59; a first digit above 2 is already the hour
  await hours.click()
  await page.keyboard.type('29')
  await expect(hours).toHaveValue('23')
  await page.keyboard.type('6')
  await expectTime(field, '23:06')
  await minutes.click()
  await page.keyboard.type('59')
  await expectTime(field, '23:59')
  await hours.click()
  await page.keyboard.type('7')
  await expect(hours).toHaveValue('07')
  await expect(minutes).toBeFocused()

  // the arrows: hours by one round the clock, minutes by five
  await minutes.fill('')
  await page.keyboard.type('00')
  await hours.focus()
  await page.keyboard.press('ArrowDown')
  await expectTime(field, '06:00')
  await minutes.focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expectTime(field, '06:10')
  await page.keyboard.press('ArrowDown')
  await expectTime(field, '06:05')
  // after an arrow the digits stay chosen: the next ones replace them
  await page.keyboard.type('20')
  await expectTime(field, '06:20')
  // ← goes back to the hours; «:» goes to the minutes
  await page.keyboard.press('ArrowLeft')
  await expect(hours).toBeFocused()
  await page.keyboard.type('9')
  await expect(hours).toHaveValue('09')
  await hours.focus()
  await page.keyboard.type('1:')
  await expect(minutes).toBeFocused()
  await expect(hours).toHaveValue('01')

  // a paste fills both boxes, in either shape; what is not an hour changes nothing
  await paste(hours, '18:30')
  await expectTime(field, '18:30')
  await paste(minutes, '1807')
  await expectTime(field, '18:07')
  await paste(hours, 'domani')
  await expectTime(field, '18:07')
  // the same time pasted over half-written boxes fills them again
  await hours.click()
  await page.keyboard.type('1')
  await paste(hours, '18:07')
  await expectTime(field, '18:07')

  // leaving the field with half an hour written completes it
  await hours.click()
  await page.keyboard.type('2')
  await form.getByRole('textbox', { name: 'Titolo' }).click()
  await expectTime(field, '02:07')

  // the ✕ empties it, and an emptied field stays empty when it is left
  await field.getByRole('button', { name: 'Ora: Senza ora' }).click()
  await expectTime(field, '')
  await expect(field).toContainText('Senza ora')
  await form.getByRole('textbox', { name: 'Titolo' }).click()
  await expectTime(field, '')
})
