import { expect, type Locator } from '@playwright/test'

// The written hour (TimeField): two boxes «HH : MM». A test writes it the way a person does,
// digits in the hours box that run on into the minutes, and reads it back from the boxes.

/** Writes `time` («16:30») in the field and leaves it, so the model takes it. */
export async function writeTime(field: Locator, time: string) {
  const hours = field.locator('[data-time-hours]')
  await hours.click()
  await hours.pressSequentially(time.replace(':', ''))
  await field.locator('[data-time-minutes]').blur()
}

/** The field shows `time` («11:00»), or nothing in both boxes for ''. */
export async function expectTime(field: Locator, time: string | RegExp) {
  if (typeof time === 'string') {
    const [h = '', m = ''] = time ? time.split(':') : []
    await expect(field.locator('[data-time-hours]')).toHaveValue(h)
    await expect(field.locator('[data-time-minutes]')).toHaveValue(m)
    return
  }
  await expect
    .poll(async () => {
      const h = await field.locator('[data-time-hours]').inputValue()
      const m = await field.locator('[data-time-minutes]').inputValue()
      return `${h}:${m}`
    })
    .toMatch(time)
}
