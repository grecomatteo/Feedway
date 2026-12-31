import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { devices, expect, test, type Page } from '@playwright/test'
import { libraryFile } from './support/media.ts'
import { assignAccount, connectedAgency, newWorkspace, send } from './support/meta.ts'
import {
  addPerson,
  adminQuery,
  newPerson,
  ownAddress,
  signIn,
  signInWithTotp,
} from './support/people.ts'
import { expectTime, writeTime } from './support/time-field.ts'
import { overlaysClosed } from './support/overlays.ts'
import { settled } from './support/settled.ts'

// The editor of a post (plan 06 Task 5, spec §11.2, §11.9; brief F02; design E1–E6): the type
// that follows the files until the person chooses, the files in their order, the text per
// platform, the accounts, the date, the draft that saves itself, the summary with its warnings
// and blocks, and who may do what. The accounts come from the fake Graph API (tools/meta-mock).

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const shots = process.env.E2E_SCREENSHOTS
/** A picture for the review, only when asked (E2E_SCREENSHOTS), named after the project. */
const shot = (page: Page, name: string) =>
  shots
    ? page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png` })
    : Promise.resolve()
const saveState = (page: Page) => page.locator('[data-save-state]')
const scheduleButton = (page: Page) => page.locator('[data-schedule]')

const accountId = async (org: string, name: string, platform: string) =>
  (
    await adminQuery<{ id: string }>(
      'select id from social_accounts where organization_id = $1 and name = $2 and platform = $3',
      [org, name, platform],
    )
  )[0]?.id ?? ''

/** An agency with Forno Luce, its Page and its Instagram (working), and two photos in its library. */
async function clientWithFiles(page: Page) {
  const owner = await newPerson('Olga Post', 'owner')
  await signInWithTotp(page.request, owner)
  const org = owner.organizationSlug
  await connectedAgency(page.request, org)
  const client = await newWorkspace(page.request, org, 'Forno Luce')
  const ig = await accountId(org, 'Forno Luce', 'instagram')
  const fb = await accountId(org, 'Forno Luce', 'facebook')
  await assignAccount(page.request, org, client.id, fb)
  await assignAccount(page.request, org, client.id, ig)
  // a seeded account has no health yet, which the checks block
  await adminQuery("update social_accounts set health = 'ok' where organization_id = $1", [org])
  const pane = await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'pane.jpg' })
  const focaccia = await libraryFile(org, client.id, owner.userId, {
    kind: 'image',
    name: 'focaccia.jpg',
  })
  return { owner, org, client, ig, fb, files: { pane, focaccia } }
}

async function pickFromLibrary(page: Page, names: string[]) {
  // on a phone the library is in the menu of «Aggiungi»
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.locator('[data-add-file]').click()
    await page.getByRole('menuitem', { name: 'Dalla libreria' }).click()
  } else await page.getByRole('button', { name: 'Dalla libreria' }).click()
  const dialog = page.getByRole('dialog', { name: 'Scegli dalla libreria' })
  for (const name of names) await dialog.getByRole('button', { name }).click()
  await dialog.getByRole('button', { name: /^Aggiungi/ }).click()
  await expect(dialog).toHaveCount(0)
}

test('a carousel from the library, reordered, a text for Instagram, one account less: all there after a reload', async ({
  page,
}) => {
  const { org, client, fb } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}`)
  // the shell's «Nuovo post» writes for the client that is open (D-89)
  await page.getByRole('link', { name: 'Nuovo post' }).locator('visible=true').click()
  await expect(page).toHaveURL(/\/post\/nuovo$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Nuovo post' })).toBeVisible()
  // no file: the four types, none chosen; nothing saved yet
  await expect(page.locator('[data-type][aria-pressed="true"]')).toHaveCount(0)
  await expect(saveState(page)).toContainText('si salva da sola')
  expect((await axe(page)).violations).toEqual([])

  await pickFromLibrary(page, ['pane.jpg', 'focaccia.jpg'])
  // two files: Carosello by itself, Foto and Reel off, why in one sentence read with them
  await expect(page.locator('[data-type="carousel"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-type="photo"]')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('[data-type="photo"]')).toHaveAccessibleDescription(
    'Con 2 file si può fare solo un carosello.',
  )
  await expect(page.getByRole('region', { name: 'File' })).toContainText('2 di 10')
  // the draft is born with its first content, and the address becomes the post's
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await expect(page).toHaveURL(/\/post\/[0-9a-f-]{36}$/)

  // the order with the keyboard: the first file goes after the second
  await page.locator('[data-entry]').first().focus()
  await page.getByRole('button', { name: 'Sposta dopo pane.jpg' }).click()
  await expect(page.locator('[data-entry]').first()).toHaveAccessibleName(/File 1: focaccia\.jpg/)

  // a text of its own for Instagram
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Il pane di segale è tornato')
  await page.getByRole('switch', { name: 'Testo diverso per Instagram e Facebook' }).click()
  await page.getByRole('tab', { name: 'Instagram' }).click()
  await page
    .getByRole('textbox', { name: 'Testo per Instagram' })
    .fill('Il pane di segale è tornato #panedisegale')
  await expect(page.locator('[data-counters]').first()).toContainText('1 di 30 hashtag')

  // the Page off: only Instagram
  await page.locator(`[data-account="${fb}"]`).click()
  await expect(
    page.locator('section[aria-labelledby="post-destinations"] [data-row-detail]'),
  ).toHaveText(/^1 di \d+$/)
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  // let the last change reach the server before the reload
  await expect(saveState(page)).not.toContainText('Salvataggio')

  await page.reload()
  // the tab of a saved post is «Modifica il post», whatever its state (D-80.6)
  await expect(page).toHaveTitle(/^Modifica il post · Forno Luce/)
  // a draft is named by the start of its text (review of fidelity, B12)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Il pane di segale è tornato' }),
  ).toBeVisible()
  await expect(page.locator('[data-entry]').first()).toHaveAccessibleName(/File 1: focaccia\.jpg/)
  await expect(page.locator('[data-type="carousel"]')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('tab', { name: 'Instagram' }).click()
  await expect(page.getByRole('textbox', { name: 'Testo per Instagram' })).toHaveValue(
    'Il pane di segale è tornato #panedisegale',
  )
  await expect(page.locator(`[data-account="${fb}"]`)).not.toBeChecked()
  expect((await axe(page)).violations).toEqual([])
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

test('dragging a tile of a carousel by its picture reorders it, with no file added to the post or the library', async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, 'the whole tile drags with a mouse')
  const { org, client } = await clientWithFiles(page)
  const inLibrary = async () =>
    (
      await adminQuery<{ n: number }>(
        'select count(*)::int as n from media where workspace_id = $1',
        [client.id],
      )
    )[0]?.n
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg', 'focaccia.jpg'])
  const tiles = page.locator('[data-entry]')
  await expect(tiles).toHaveCount(2)
  await expect(tiles.first()).toHaveAccessibleName(/File 1: pane\.jpg/)
  await expect(tiles.first().locator('img')).toBeVisible()
  expect(await inLibrary()).toBe(2)

  // the picture is not a native drag: in Chromium that drag carries the image as a file, and
  // the drop zone around the tiles took it as a new upload (report of the 0.19.0 test, 2.1)
  const cancelled = await tiles
    .first()
    .locator('img')
    .evaluate(
      (img) => !img.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true })),
    )
  expect(cancelled).toBe(true)

  // the mouse takes the whole tile, not only its handle
  const from = await tiles.first().boundingBox()
  const to = await tiles.last().boundingBox()
  if (!from || !to) throw new Error('tiles not laid out')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(tiles.first()).toHaveAccessibleName(/File 1: focaccia\.jpg/)
  await expect(tiles).toHaveCount(2)
  await expect(page.getByRole('region', { name: 'File' })).toContainText('2 di 10')
  await expect(page.getByTestId('uploads-dock')).toHaveCount(0)
  expect(await inLibrary()).toBe(2)

  // a picture of the page (the preview's) dropped on the zone carries a file in Chromium: it is
  // no upload
  const zone = page.locator('[data-drop]')
  const shown = page.locator('[data-preview-file] img').first()
  await shown.dispatchEvent('dragstart')
  const picture = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(64)], 'image.jpg', { type: 'image/jpeg' }))
    return data
  })
  await zone.dispatchEvent('drop', { dataTransfer: picture })
  await expect(tiles).toHaveCount(2)
  await expect(page.getByTestId('uploads-dock')).toHaveCount(0)
  expect(await inLibrary()).toBe(2)
  await shown.dispatchEvent('dragend')

  // a click on a tile is still a click: it gives the focus and its buttons, it moves nothing
  await tiles.first().click()
  await expect(page.getByRole('button', { name: 'Sposta dopo focaccia.jpg' })).toBeVisible()
  await expect(tiles.first()).toHaveAccessibleName(/File 1: focaccia\.jpg/)
})

test('at most 10 files: the library stops at 10, and the files over them are left out (D-118)', async ({
  page,
}) => {
  const { owner, org, client } = await clientWithFiles(page)
  const more = Array.from({ length: 9 }, (_, i) => `foto-${String(i + 1)}.jpg`)
  for (const name of more) await libraryFile(org, client.id, owner.userId, { kind: 'image', name })
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)

  await pickFromLibrary(page, ['pane.jpg'])
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.locator('[data-add-file]').click()
    await page.getByRole('menuitem', { name: 'Dalla libreria' }).click()
  } else await page.getByRole('button', { name: 'Dalla libreria' }).click()
  const dialog = page.getByRole('dialog', { name: 'Scegli dalla libreria' })
  await expect(dialog.locator('[data-picker-room]')).toHaveText(
    'Puoi sceglierne ancora 9: un post ha al massimo 10 file.',
  )
  for (const name of more) await dialog.getByRole('button', { name }).click()
  await expect(dialog.locator('[data-picker-room]')).toHaveText(
    'Hai scelto tutti i file che il post può avere: al massimo 10.',
  )
  // the 11th cannot be ticked
  const focaccia = dialog.getByRole('button', { name: 'focaccia.jpg' })
  await expect(focaccia).toHaveAttribute('aria-disabled', 'true')
  await focaccia.click({ force: true })
  await expect(focaccia).toHaveAttribute('aria-pressed', 'false')
  expect((await axe(page)).violations).toEqual([])
  // one ticked off: one place again; 9 files go in
  await dialog.getByRole('button', { name: 'foto-9.jpg' }).click()
  await expect(dialog.locator('[data-picker-room]')).toHaveText(
    'Puoi sceglierne ancora uno: un post ha al massimo 10 file.',
  )
  await dialog.getByRole('button', { name: 'Aggiungi 8 file' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-entry]')).toHaveCount(9)

  // three files for the last place: the one the browser refuses takes none, the second goes
  // in, the third is left out and said
  const jpeg = await readFile(new URL('./fixtures/frame.jpg', import.meta.url))
  await page.locator('[data-post-input]').setInputFiles([
    { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('ciao') },
    { name: 'forno.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'vetrina.jpg', mimeType: 'image/jpeg', buffer: jpeg },
  ])
  await expect(page.locator('[data-media-left-out]')).toHaveText(
    'Un file non aggiunto: un post ha al massimo 10 file.',
  )
  await expect(page.getByRole('alert').filter({ hasText: 'nota.txt' })).toBeVisible()
  await expect(page.locator('[data-entry]')).toHaveCount(10)
  await expect(page.locator('[data-entry]').last()).toHaveAccessibleName(/forno\.jpg/)

  const files = page.getByRole('region', { name: 'File' })
  await expect(files).toContainText('10 di 10')
  await expect(page.locator('[data-add-file]')).toBeDisabled()
  await expect(page.locator('[data-media-full]')).toHaveText(
    'Il post ha già 10 file, il massimo. Per aggiungerne un altro, togline uno.',
  )
  expect((await axe(page)).violations).toEqual([])

  // one taken out: there is room again
  await page.locator('[data-entry]').first().focus()
  await page.getByRole('button', { name: 'Togli pane.jpg dal post' }).click()
  await expect(page.locator('[data-add-file]')).toBeEnabled()
  await expect(page.locator('[data-media-left-out]')).toHaveCount(0)
})

test('a new post is not in red: what it lacks is one line until «Programma» (review 1/12, 22)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const summary = page.locator('[data-checks]').filter({ visible: true }).first()
  await expect(summary.locator('[data-gaps]')).toHaveText(/^Mancano: file/)
  await expect(summary.locator('[data-outcome="no_media"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Risolvi/ })).toHaveCount(0)
  expect((await axe(page)).violations).toEqual([])
  // «Programma» leads to the checks, and from then on what is missing is a fault
  // aria-disabled: off to see, still answering a click
  await scheduleButton(page).filter({ visible: true }).first().click({ force: true })
  await expect(summary.locator('[data-outcome="no_media"]')).toBeVisible()
  await expect(summary.locator('[data-gaps]')).toHaveCount(0)
})

test('schedule, back to draft, cancel: the actions of a Publisher and up', async ({ page }) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg'])
  await expect(page.locator('[data-type="photo"]')).toHaveAttribute('aria-pressed', 'true')
  // the date proposed is ahead, in the panel's own fields (never the browser's); Rome, the
  // default zone, is not said (Matteo 18/11)
  await expect(page.locator('input[type="date"], input[type="time"]')).toHaveCount(0)
  await expect(page.locator('[data-day-field]')).toHaveAccessibleName(
    /^Giorno: \p{L}+ \d{1,2} \p{L}+/u,
  )
  await expectTime(page.locator('[data-time-field]'), /^\d\d:\d\d$/)
  // the next day with the keyboard, then an hour written as people write it
  const day = await page.locator('[data-day-field]').getAttribute('aria-label')
  await page.locator('[data-day-field]').click()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-day-field]')).not.toHaveAccessibleName(day ?? '')
  await writeTime(page.locator('[data-time-field]'), '18:30')
  await expectTime(page.locator('[data-time-field]'), '18:30')
  // two accounts: no search, «Gruppi» or «Seleziona tutti» above them (from six up)
  await expect(page.locator('[data-destinations-tools]')).toHaveCount(0)
  await expect(page.getByText(/ora di Roma/)).toHaveCount(0)
  await expect(scheduleButton(page)).toBeEnabled({ timeout: 15_000 })
  await expect(scheduleButton(page)).toHaveText(/Programma su 2 account/)
  await scheduleButton(page).click()
  // back to the client's calendar, with the confirmation and the way back to the post (screen 12)
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario$`))
  const toast = page.locator('[data-toast]')
  await expect(toast).toContainText(/Programmato per \p{L}+ \d{1,2} \p{L}+( \d{4})? alle 18:30/u)
  await toast.getByRole('link', { name: 'Apri' }).click()
  // followed, the confirmation goes: on a phone it would cover the editor's buttons
  await expect(toast).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'Post programmato' })).toBeVisible()

  // a change not saved yet is kept when the post goes back to draft
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Il pane del martedì')
  // the two rare actions of a scheduled post are in its «⋯» (review 1/12, 5)
  await expect(page.getByRole('button', { name: 'Riporta in bozza' })).toHaveCount(0)
  await page
    .getByRole('button', { name: 'Altre azioni del post' })
    .filter({ visible: true })
    .first()
    .click()
  await page.getByRole('menuitem', { name: 'Riporta in bozza' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Il pane del martedì' })).toBeVisible()
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue(
    'Il pane del martedì',
  )
  await expect(scheduleButton(page)).toBeEnabled({ timeout: 15_000 })
  await scheduleButton(page).click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario$`))
  await page.locator('[data-toast]').getByRole('link', { name: 'Apri' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Post programmato' })).toBeVisible()
  await page
    .getByRole('button', { name: 'Altre azioni del post' })
    .filter({ visible: true })
    .first()
    .click()
  await page.getByRole('menuitem', { name: 'Annulla programmazione' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Annulla programmazione' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Post annullato' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Elimina post' })).toBeVisible()
  await overlaysClosed(page)
  expect((await axe(page)).violations).toEqual([])
})

test('a reel too short is blocked, and «Programma» stays off', async ({ page }) => {
  const { org, client, owner } = await clientWithFiles(page)
  const clip = await libraryFile(org, client.id, owner.userId, { kind: 'video', name: 'corto.mov' })
  // the checks read what the worker found in the file
  await adminQuery('update media set duration_ms = 2000, analysis = $2 where id = $1', [
    clip,
    JSON.stringify({
      kind: 'video',
      format: 'mp4',
      sizeBytes: 4_000_000,
      width: 1080,
      height: 1920,
      durationMs: 2000,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      faststart: true,
    }),
  ])
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['corto.mov'])
  await expect(page.locator('[data-type="reel"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-outcome="reel_too_short"]')).toBeVisible({ timeout: 15_000 })
  await expect(scheduleButton(page)).toBeDisabled()
  await expect(page.getByRole('button', { name: /Risolvi/ })).toBeVisible()
})

test('a file still being prepared: «In attesa del file 2», no false blocks (D-80.1)', async ({
  page,
}) => {
  const { org, client, owner } = await clientWithFiles(page)
  await libraryFile(org, client.id, owner.userId, {
    kind: 'video',
    name: 'forno.mov',
    status: 'processing',
  })
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg', 'forno.mov'])
  await expect(page.locator('[data-type="carousel"]')).toHaveAttribute('aria-pressed', 'true')
  const summary = page.locator('[data-checks]').locator('visible=true')
  await expect(summary.locator('[data-outcome="media_processing"]')).toHaveText(
    /In attesa del file 2/,
    { timeout: 15_000 },
  )
  // the carousel counts the file, Facebook's choice about the video waits for it
  await expect(summary.locator('[data-outcome="carousel_too_few"]')).toHaveCount(0)
  await expect(summary.locator('[data-outcome="carousel_mixed_with_facebook"]')).toHaveCount(0)
  await expect(summary.locator('[data-missing]')).toHaveCount(0)
  await expect(summary).toContainText('In attesa di 1 file')
  await expect(scheduleButton(page)).toBeDisabled()
})

test('a reel with a cover still being prepared: the checks follow it without a reload (0.21.3, 4)', async ({
  page,
}) => {
  const { org, client, owner, ig } = await clientWithFiles(page)
  const clip = await libraryFile(org, client.id, owner.userId, { kind: 'video', name: 'clip.mov' })
  const processed = () =>
    adminQuery(
      `update media set status = 'ready', progress = null, width = 1080, height = 1920,
              checks = '{"fixes":[],"warnings":[]}'::jsonb
        where organization_id = $1 and status = 'processing'`,
      [org],
    )
  const summary = page.locator('[data-checks]').locator('visible=true')
  const waits = summary.locator('[data-outcome="media_processing"]')
  const tomorrow = new Date(Date.now() + 36 * 3_600_000).toISOString().slice(0, 10)

  await test.step('uploaded from the computer', async () => {
    await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
    await pickFromLibrary(page, ['clip.mov'])
    await expect(page.locator('[data-type="reel"]')).toHaveAttribute('aria-pressed', 'true')
    await page
      .locator('[data-cover-file]')
      .setInputFiles(new URL('./fixtures/frame.jpg', import.meta.url).pathname)
    await expect(waits).toBeVisible({ timeout: 20_000 })
    await processed()
    await expect(waits).toHaveCount(0, { timeout: 20_000 })
  })

  await test.step('in a saved draft opened again', async () => {
    const cover = await libraryFile(org, client.id, owner.userId, {
      kind: 'image',
      name: 'copertina.jpg',
      status: 'processing',
    })
    const { id } = (await send(
      page.request,
      'POST',
      `/api/v1/orgs/${org}/workspaces/${client.id}/posts`,
      {
        type: 'reel',
        mediaIds: [clip],
        cover: { source: 'image', mediaId: cover },
        destinations: [{ accountId: ig }],
        when: { localDate: tomorrow, localTime: '18:00' },
      },
    )) as { id: string }
    await page.goto(`/${org}/spazi/${client.slug}/post/${id}`)
    await expect(waits).toBeVisible({ timeout: 20_000 })
    await processed()
    await expect(waits).toHaveCount(0, { timeout: 20_000 })
  })
})

test('a file sent from the chat or a link: the editor sees it ready without a reload (0.20.0, 4)', async ({
  page,
}) => {
  const { org, client, owner } = await clientWithFiles(page)
  const id = await libraryFile(org, client.id, owner.userId, {
    kind: 'image',
    name: 'dalla-chat.jpg',
    status: 'processing',
  })
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['dalla-chat.jpg'])
  const summary = page.locator('[data-checks]').locator('visible=true')
  await expect(summary.locator('[data-outcome="media_processing"]')).toBeVisible({
    timeout: 15_000,
  })
  // the worker finishes it: no upload of this tab follows it
  await adminQuery(
    `update media set status = 'ready', progress = null,
            checks = '{"fixes":[],"warnings":[]}'::jsonb where id = $1`,
    [id],
  )
  await expect(summary.locator('[data-outcome="media_processing"]')).toHaveCount(0, {
    timeout: 20_000,
  })
})

test('a post of an archived client: the summary says why, never «Controlli non riusciti» (D-80.5)', async ({
  page,
}) => {
  const { org, client, files } = await clientWithFiles(page)
  const made = await page.request.post(`/api/v1/orgs/${org}/workspaces/${client.id}/posts`, {
    headers: { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' },
    data: { type: 'photo', caption: { common: 'Il pane di oggi' }, mediaIds: [files.pane] },
  })
  expect(made.ok()).toBe(true)
  const { id } = (await made.json()) as { id: string }
  await adminQuery('update workspaces set archived_at = now() where id = $1', [client.id])
  await page.goto(`/${org}/spazi/${client.slug}/post/${id}`)
  const summary = page.locator('[data-checks]').locator('visible=true')
  await expect(summary.locator('[data-archived]')).toHaveText(
    'Il cliente è archiviato: non si programmano post.',
  )
  await expect(summary).not.toContainText('Controlli non riusciti')
})

test('a saved draft without text is «Bozza senza testo»; the preview follows the theme (D-102.5, D-102.10)', async ({
  page,
  isMobile,
}) => {
  const { org, client } = await clientWithFiles(page)
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await expect(page.getByRole('heading', { level: 1, name: 'Nuovo post' })).toBeVisible()
  await pickFromLibrary(page, ['pane.jpg'])
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Bozza senza testo' })).toBeVisible()

  test.skip(isMobile, 'the preview is beside the form on a computer')
  const frame = page.locator('aside [data-preview] [data-preview-frame]')
  await expect(frame).toHaveAttribute('data-preview-app', 'instagram')
  const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  await expect(frame).toHaveCSS('background-color', dark ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)')
})

test('a warning to answer: the choice is saved, then the post can be scheduled', async ({
  page,
}) => {
  const { org, client, owner } = await clientWithFiles(page)
  const tall = await libraryFile(org, client.id, owner.userId, { kind: 'image', name: 'alta.jpg' })
  // 1080×2160: too tall for the feed of Instagram (4:5 at most)
  await adminQuery('update media set width = 1080, height = 2160, analysis = $2 where id = $1', [
    tall,
    JSON.stringify({
      kind: 'image',
      format: 'jpeg',
      sizeBytes: 2_000_000,
      width: 1080,
      height: 2160,
      colorSpace: 'srgb',
      hasMetadata: false,
    }),
  ])
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['alta.jpg'])
  const warning = page.locator('[data-outcome="photo_aspect_ratio"]')
  await expect(warning).toBeVisible({ timeout: 15_000 })
  await expect(scheduleButton(page)).toBeDisabled()
  await warning.getByRole('radio', { name: /Aggiungi le bande/ }).check()
  await expect(scheduleButton(page)).toBeEnabled({ timeout: 15_000 })
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  // the address follows the draft right after its first save
  await expect(page).not.toHaveURL(/\/post\/nuovo/)
  await page.reload()
  await expect(
    page
      .locator('[data-outcome="photo_aspect_ratio"]')
      .getByRole('radio', { name: /Aggiungi le bande/ }),
  ).toBeChecked({ timeout: 15_000 })
})

test('an Editor only saves drafts, and sees a draft of another without changing it', async ({
  page,
  browser,
}) => {
  const { org, client } = await clientWithFiles(page)
  // the Owner's draft
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('La bozza di Olga')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  const olgaPost = page.url()

  const editor = await addPerson(org, 'Elia Editor', 'member', [
    { workspaceId: client.id, role: 'editor' },
  ])
  const other = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? '' })
  const elia = await other.newPage()
  await ownAddress(elia)
  await signIn(elia.request, editor)
  await elia.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  // «Salva ed esci», at the top on a computer and at the bottom on a phone: no «Salva bozza»
  await expect(elia.getByRole('button', { name: 'Salva ed esci' })).toBeVisible()
  await expect(elia.getByRole('button', { name: 'Salva bozza' })).toHaveCount(0)
  await expect(elia.locator('[data-schedule]')).toHaveCount(0)
  await expect(elia.getByRole('group', { name: 'Quando esce' })).toHaveCount(0)
  await expect(elia.getByText('La programma chi nel cliente può pubblicare.')).toBeVisible()
  expect((await axe(elia)).violations).toEqual([])

  await elia.goto(olgaPost)
  await expect(elia.getByText("È la bozza di un'altra persona")).toBeVisible()
  await expect(elia.getByRole('textbox', { name: 'Testo comune' })).toHaveAttribute('readonly', '')
  await other.close()
})

test('an Editor reads the post of another: no red failure of the checks, the preview as it is saved', async ({
  page,
  browser,
  isMobile,
}) => {
  const { org, client, ig, fb, files } = await clientWithFiles(page)
  const made = await page.request.post(`/api/v1/orgs/${org}/workspaces/${client.id}/posts`, {
    headers: { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' },
    data: {
      type: 'photo',
      caption: { common: 'Il pane di Olga' },
      mediaIds: [files.pane],
      destinations: [{ accountId: ig }, { accountId: fb }],
    },
  })
  expect(made.ok()).toBe(true)
  const { id } = (await made.json()) as { id: string }

  const editor = await addPerson(org, 'Elia Lettore', 'member', [
    { workspaceId: client.id, role: 'editor' },
  ])
  const other = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL ?? '',
    ...(isMobile ? { viewport: page.viewportSize(), isMobile, hasTouch: true } : {}),
  })
  const elia = await other.newPage()
  await ownAddress(elia)
  await signIn(elia.request, editor)
  // the server refuses them the checks (403): they are not asked
  let checksAsked = 0
  elia.on('request', (r) => {
    if (r.url().includes('/post-checks')) checksAsked += 1
  })
  await elia.goto(`/${org}/spazi/${client.slug}/post/${id}`)
  await expect(elia.getByText("È la bozza di un'altra persona")).toBeVisible()
  const summary = elia.locator('[data-checks]').locator('visible=true')
  await expect(summary.locator('[data-checks-off]')).toHaveText(
    'I controlli li vede chi può cambiare questo post.',
  )
  await expect(elia.getByText('Controlli non riusciti')).toHaveCount(0)

  if (isMobile) await elia.getByRole('button', { name: 'Anteprima' }).click()
  const shown = elia.locator('[data-preview]').locator('visible=true')
  const tabs = shown.getByRole('group', { name: 'Come esce' })
  await expect(tabs.getByRole('button', { name: 'Feed' })).toBeVisible()
  await expect(tabs.getByRole('button', { name: 'Facebook' })).toBeVisible()
  await expect(shown.locator('[data-preview-file] img').first()).toBeVisible()
  await expect(shown).toContainText('Il pane di Olga')
  // the crops and the choices come with the checks: the note does not promise them
  if (isMobile) await expect(shown).toContainText('Qui mancano i ritagli e le scelte del post.')
  await tabs.getByRole('button', { name: 'Facebook' }).click()
  await expect(shown.locator('[data-preview-frame]')).toHaveAttribute(
    'data-preview-app',
    'facebook',
  )
  expect(checksAsked).toBe(0)
  expect((await axe(elia)).violations).toEqual([])
  await other.close()
})

test('two tabs on the same draft: the second save is a conflict, and the text is not lost', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Prima')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  const second = await page.context().newPage()
  await second.goto(page.url())
  await second.getByRole('textbox', { name: 'Testo comune' }).fill('Dalla seconda scheda')
  await expect(saveState(second)).toContainText('Bozza salvata alle', { timeout: 10_000 })

  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Dalla prima scheda')
  await expect(saveState(page)).toContainText('Modificato da un', { timeout: 10_000 })
  await expect(page.getByRole('alert').filter({ hasText: 'ricarica per vedere' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue(
    'Dalla prima scheda',
  )
  await page.getByRole('button', { name: 'Ricarica' }).click()
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue(
    'Dalla seconda scheda',
  )
})

test('the network falls during the save: «Non salvata: riprova», never «Salvata»', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.route('**/posts', (route) =>
    route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue(),
  )
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Senza rete')
  await expect(saveState(page)).toContainText('Non salvata: riprova', { timeout: 10_000 })
  await page.unroute('**/posts')
  await page.getByRole('button', { name: 'Riprova' }).click()
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
})

test('without network: «Non salvata» on one line beside «Riprova», the checks wait for the network (prova 0.19.0, 2.2.3)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg'])
  const caption = page.getByRole('textbox', { name: 'Testo comune' })
  await caption.fill('Con la rete')
  await expect(saveState(page)).toContainText('Bozza salvata', { timeout: 10_000 })

  // no answer from here on: the requests already on their way still finish, as they would on a
  // phone that loses the network between two of them (setOffline can leave one hanging in CI)
  const offlineRoute = '**/api/v1/**'
  await page.route(offlineRoute, (route) => route.abort('internetdisconnected'))
  await caption.fill('Senza la rete')
  const state = saveState(page).filter({ visible: true })
  await expect(state).toContainText('Non salvata', { timeout: 10_000 })
  const offline = page.locator('[data-checks-offline]')
  await expect(offline).toHaveText('Sei senza rete: i controlli ripartono quando torna.', {
    timeout: 10_000,
  })
  await expect(page.getByText('comunica questo codice')).toHaveCount(0)
  await expect(page.getByText('Controlli non riusciti')).toHaveCount(0)
  // on a phone the state is one line, and «Riprova» stands beside it, not over it
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    const retry = page.getByRole('button', { name: 'Riprova' }).filter({ visible: true })
    const [stateBox, retryBox] = await Promise.all([state.boundingBox(), retry.boundingBox()])
    // a narrow phone or a wider font once squeezed «Non salvata» to nothing
    expect(stateBox?.width ?? 0).toBeGreaterThan(60)
    expect(stateBox?.height ?? Infinity).toBeLessThanOrEqual(24)
    expect((stateBox?.x ?? Infinity) + (stateBox?.width ?? 0)).toBeLessThanOrEqual(retryBox?.x ?? 0)
  }
  await shot(page, 'editor-senza-rete')

  // the network is back: the draft saves itself and the checks run again
  await page.unroute(offlineRoute)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(saveState(page).filter({ visible: true })).toContainText('Bozza salvata', {
    timeout: 10_000,
  })
  await expect(offline).toHaveCount(0)
})

test('a post that is not there: «Post non trovato», never «Nuovo post» (prova 0.19.0, 2.3.5)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/00000000-0000-4000-8000-000000000000`)
  await expect(page.getByRole('alert')).toContainText("Questo post non c'è più")
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Post non trovato')
  // the tab says it too, not «Modifica il post» (test of 0.20.0, minor)
  await expect(page).toHaveTitle(/^Post non trovato · Forno Luce/)
})

test('on the computer the state of the save is whole beside a long title (0.20.0, minor)', async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, 'the state is written on the computer')
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page
    .getByRole('textbox', { name: 'Testo comune' })
    .fill('Il pane di segale è tornato in forno con la farina del mulino di Sanseverino, da oggi')
  const state = page.locator('[data-save-state]').first()
  await expect(state).toContainText('Bozza salvata alle', { timeout: 10_000 })
  const text = state.locator('span').first()
  const cut = await text.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  expect(cut).toBe(false)
  // the client's name keeps its place beside the long title (prova 0.21.0, 7)
  const name = page.locator('[data-editor-client]')
  await expect(name).toContainText('Forno Luce')
  const shown = await name.locator('.truncate').evaluate((el) => el.clientWidth)
  expect(shown).toBeGreaterThan(40)
})

test('on the phone a long title takes two lines before «…» (0.20.0, minor)', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) >= 768, 'the phone')
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page
    .getByRole('textbox', { name: 'Testo comune' })
    .fill('Il pane di segale è tornato in forno con la farina del mulino')
  const title = page.getByRole('heading', { level: 1 })
  await expect(title).toHaveText('Il pane di segale è tornato in forno con la farina del mulino')
  const box = await title.evaluate((el) => ({
    lines: Math.round(
      el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    ),
    clamp: getComputedStyle(el).webkitLineClamp,
  }))
  // two lines, then «…» only for what does not fit in them
  expect(box).toEqual({ lines: 2, clamp: '2' })
  // the bar keeps its height
  expect((await page.locator('[data-editor-bar]').boundingBox())?.height).toBeLessThanOrEqual(53)
})

test('a save that reached the server but lost its answer: the next one is not a conflict (D-120.1)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const text = page.getByRole('textbox', { name: 'Testo comune' })
  await text.fill('Prima')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  // the network falls after the server saved: the answer never comes back
  let lost = 0
  await page.route('**/posts/*', async (route) => {
    if (route.request().method() !== 'PATCH' || lost > 0) return route.continue()
    lost++
    await route.fetch()
    await route.abort('internetdisconnected')
  })
  await text.fill('Seconda, arrivata')
  await expect(saveState(page)).toContainText('Non salvata: riprova', { timeout: 10_000 })
  await text.fill('Terza, dopo la rete')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await expect(page.getByText('Modificato da un')).toHaveCount(0)
  await page.reload()
  await expect(text).toHaveValue('Terza, dopo la rete')
})

test('the day from the calendar, then the time: one person is never «another person» (D-131.1)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const text = page.getByRole('textbox', { name: 'Testo comune' })
  await text.fill('Una bozza')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  // the draft opened again, on a slow network (124 ms of ping in the test of 0.14.0)
  await page.reload()
  await expect(text).toHaveValue('Una bozza')
  await page.route('**/api/v1/**', async (route) => {
    await new Promise((r) => setTimeout(r, 400))
    await route.continue()
  })
  const versions: number[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().includes('/posts/'))
      versions.push((r.postDataJSON() as { version: number }).version)
  })
  await page.locator('[data-day-field]').click()
  const days = page.locator('[data-day-picker] [data-day]')
  await days.nth(20).click()
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await writeTime(page.locator('[data-time-field]'), '11:30')
  await text.fill('Una bozza, poi l’ora')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await expect(page.getByText('Modificato da un')).toHaveCount(0)
  expect(new Set(versions).size).toBe(versions.length)
  await page.unroute('**/api/v1/**')
  await page.reload()
  await expect(text).toHaveValue('Una bozza, poi l’ora')
})

test('in the evening the post goes to tomorrow, and «Quando» says it (D-120.5)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  // 20:30 UTC, evening in Rome: today's 14:00 (a new client's usual time) is gone, tomorrow
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
  await page.clock.setFixedTime(new Date(`${today}T20:30:00Z`))
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const line = page.locator('[data-when-tomorrow]')
  await expect(line).toHaveText(/Domani, \p{L}+ \d{1,2} \p{L}+( \d{4})? alle 14:00$/u)
  const day = page.locator('[data-day-field]')
  const tomorrow = await day.getAttribute('aria-label')
  // a time still ahead tonight: the day the editor proposed comes back to today (D-131.4)
  await writeTime(page.locator('[data-time-field]'), '23:00')
  await expect(line).toHaveCount(0)
  await expect(day).not.toHaveAttribute('aria-label', tomorrow ?? '')
  // a time already gone today goes to tomorrow again, and «Quando» says it
  await writeTime(page.locator('[data-time-field]'), '09:30')
  await expect(line).toContainText('alle 09:30')
  await expect(day).toHaveAttribute('aria-label', tomorrow ?? '')
  // a day the person chose stays, whatever the time
  await day.click()
  await page.locator('[data-day-picker] [data-day]').nth(25).click()
  const chosen = await day.getAttribute('aria-label')
  await writeTime(page.locator('[data-time-field]'), '23:00')
  await expect(day).toHaveAttribute('aria-label', chosen ?? '')
  expect((await axe(page)).violations).toEqual([])
})

// P1 of the stage 6 review: «Esci lo stesso» leaves, and the post stays as it was
test('a scheduled post changed: «Esci lo stesso» leaves, and the post stays as it was', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg'])
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Il pane del lunedì')
  await expect(scheduleButton(page)).toBeEnabled({ timeout: 15_000 })
  await scheduleButton(page).click()
  await page.locator('[data-toast]').getByRole('link', { name: 'Apri' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Post programmato' })).toBeVisible()
  const postUrl = page.url()

  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Una modifica da buttare')
  await page.getByRole('main').getByRole('link', { name: 'Forno Luce' }).click()
  const dialog = page.getByRole('dialog', { name: 'Uscire senza salvare?' })
  await expect(dialog).toBeVisible()
  // «Resta qui» first: the page and the change are still there
  await dialog.getByRole('button', { name: 'Resta qui' }).click()
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue(
    'Una modifica da buttare',
  )
  await page.getByRole('main').getByRole('link', { name: 'Forno Luce' }).click()
  await dialog.getByRole('button', { name: 'Esci lo stesso' }).click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario$`))

  await page.goto(postUrl)
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue(
    'Il pane del lunedì',
  )
})

test('a draft that cannot be saved (no network): «Esci lo stesso» leaves', async ({ page }) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Prima della rete')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  const draftUrl = page.url()
  await page.route('**/posts/*', (route) =>
    route.request().method() === 'PATCH' ? route.abort('internetdisconnected') : route.continue(),
  )
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Senza rete')
  await expect(saveState(page)).toContainText('Non salvata: riprova', { timeout: 10_000 })
  await page.getByRole('main').getByRole('link', { name: 'Forno Luce' }).click()
  await page
    .getByRole('dialog', { name: 'Uscire senza salvare?' })
    .getByRole('button', { name: 'Esci lo stesso' })
    .click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario$`))
  await page.unroute('**/posts/*')
  // the change left behind was not saved
  await page.goto(draftUrl)
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue('Prima della rete')
})

test('leaving a new post while a file uploads: the page changes, the upload goes on in the corner', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  // the pieces wait: the file is still uploading when the person leaves
  await page.route('**/uploads/*/parts/*', () => undefined)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await page
    .locator('[data-post-input]')
    .setInputFiles(new URL('./fixtures/clip.mp4', import.meta.url).pathname)
  await expect(page.getByRole('group', { name: /clip\.mp4/ })).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Forno Luce' }).click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario$`))
  await expect(page.getByTestId('uploads-dock')).toContainText('clip.mp4')
})

test('a file uploaded from the editor that is already in the library says so (D-120.3)', async ({
  page,
}) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const frame = new URL('./fixtures/frame.jpg', import.meta.url).pathname
  await page.locator('[data-post-input]').setInputFiles(frame)
  const first = page.getByRole('group', { name: /frame\.jpg/ })
  await expect(first).toBeVisible()
  await expect(page.locator('[data-entry-duplicate]')).toHaveCount(0)
  await expect(saveState(page)).toHaveText(/salvata/i, { timeout: 20_000 })
  await page.locator('[data-post-input]').setInputFiles({
    name: 'frame copia.jpg',
    mimeType: 'image/jpeg',
    buffer: await readFile(frame),
  })
  await expect(page.locator('[data-media-duplicates]')).toHaveText(
    'frame copia.jpg è uguale a «frame.jpg», già nella libreria.',
    { timeout: 20_000 },
  )
  await expect(page.getByRole('group', { name: /frame copia\.jpg · Doppione/ })).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
})

// P6 of the stage 6 review: a file that finishes after the editor closed goes into its draft
test.describe('a file that finishes after leaving the editor goes into the post', () => {
  const filesOf = async (where: string, value: string) =>
    adminQuery<{ post_id: string; name: string }>(
      `select pm.post_id, m.original_name as name from post_media pm
         join media m on m.organization_id = pm.organization_id and m.id = pm.media_id
        where ${where} = $1 order by pm.position`,
      [value],
    )

  async function leaveWhileUploading(page: Page, slug: string) {
    // the pieces wait at a gate until the person has left; a piece the client gave up on
    // and sent again waits there too
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (open = resolve))
    let held = 0
    await page.route('**/uploads/*/parts/*', async (route) => {
      held++
      await gate
      await route.continue().catch(() => undefined)
    })
    await page
      .locator('[data-post-input]')
      .setInputFiles(new URL('./fixtures/clip.mp4', import.meta.url).pathname)
    await expect.poll(() => held).toBeGreaterThan(0)
    await page.getByRole('main').getByRole('link', { name: 'Forno Luce' }).click()
    await expect(page).toHaveURL(new RegExp(`/spazi/${slug}/calendario$`))
    open()
  }

  test('into the draft it was on', async ({ page }) => {
    const { org, client } = await clientWithFiles(page)
    await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
    await pickFromLibrary(page, ['pane.jpg'])
    await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
    // the address becomes the post's right after its first save
    await expect(page).toHaveURL(/\/post\/[0-9a-f-]{36}$/)
    const postId = page.url().split('/').pop() ?? ''
    await leaveWhileUploading(page, client.slug)
    await expect
      .poll(async () => (await filesOf('pm.post_id', postId)).map((f) => f.name), {
        timeout: 20_000,
      })
      .toEqual(['pane.jpg', 'clip.mp4'])
  })

  test('a new post with only that file: the draft is made with it, once', async ({ page }) => {
    const { org, client } = await clientWithFiles(page)
    await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
    await leaveWhileUploading(page, client.slug)
    await expect
      .poll(async () => (await filesOf('pm.workspace_id', client.id)).map((f) => f.name), {
        timeout: 20_000,
      })
      .toEqual(['clip.mp4'])
  })
})

test('a Viewer reads a post: no actions, no library, no thumbnails', async ({ page, browser }) => {
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg'])
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Da vedere soltanto')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await expect(page).not.toHaveURL(/\/post\/nuovo/)
  const address = new URL(page.url()).pathname

  const viewer = await addPerson(org, 'Vera Vista', 'member', [
    { workspaceId: client.id, role: 'viewer' },
  ])
  const other = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? '' })
  const vera = await other.newPage()
  await ownAddress(vera)
  await signIn(vera.request, viewer)
  await vera.goto(address)
  await expect(vera.getByText('Puoi vedere il post, non modificarlo.')).toBeVisible()
  await expect(vera.getByRole('textbox', { name: 'Testo comune' })).toHaveAttribute('readonly', '')
  await expect(vera.getByRole('button', { name: 'Dalla libreria' })).toHaveCount(0)
  await expect(vera.locator('[data-add-file]')).toHaveCount(0)
  await expect(vera.getByRole('button', { name: /^Salva (bozza|ed esci)$/ })).toHaveCount(0)
  await expect(vera.locator('[data-schedule]')).toHaveCount(0)
  await expect(vera.getByRole('main').locator('img')).toHaveCount(0)
  expect((await axe(vera)).violations).toEqual([])
  await other.close()
})

// the row at the top (Task R5): «Salva ed esci» saves on the way out; the row fits from 1024 px
test('«Salva ed esci» saves the draft and leaves; the row at the top fits at 1024 px', async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, 'the row at the top is on a computer')
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg'])
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Prima di uscire')
  await expect(saveState(page)).toContainText('Bozza salvata alle', { timeout: 10_000 })
  await expect(page).toHaveURL(/\/post\/[0-9a-f-]{36}$/)
  const draftUrl = page.url()

  // the widest row: a draft with what is missing and both buttons, at the narrowest computer
  await page.setViewportSize({ width: 1024, height: 900 })
  await expect(page.locator('[data-editor-bar]')).toBeVisible()
  const bar = page.locator('[data-editor-bar]')
  expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expect(scheduleButton(page)).toBeInViewport({ ratio: 1 })

  // a change typed just now goes with the person when they leave
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Salvato uscendo')
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client.slug}/calendario$`))
  await page.goto(draftUrl)
  await expect(page.getByRole('textbox', { name: 'Testo comune' })).toHaveValue('Salvato uscendo')

  // with no network the save fails, and leaving asks first
  await page.route('**/posts/*', (route) =>
    route.request().method() === 'PATCH' ? route.abort('internetdisconnected') : route.continue(),
  )
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Senza rete')
  await page.getByRole('button', { name: 'Salva ed esci' }).click()
  await expect(page.getByRole('dialog', { name: 'Uscire senza salvare?' })).toBeVisible()
})

test('on a phone: one bar at the bottom with the state and «Programma», away while the keyboard is open', async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) >= 1024, 'the bar at the bottom is on a phone')
  const { org, client } = await clientWithFiles(page)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  await pickFromLibrary(page, ['pane.jpg'])
  await page.getByRole('textbox', { name: 'Testo comune' }).fill('Il pane del lunedì')
  const bar = page.locator('[data-action-bar]')
  await expect(bar.locator('[data-save-state]')).toContainText(
    /Bozza salvata\s*alle \d{1,2}:\d\d/,
    {
      timeout: 10_000,
    },
  )
  await expect(bar.locator('[data-schedule]')).toHaveText(/Programma su 2 account/)
  // writing with no keyboard on screen (a computer's keyboard, a phone emulated) keeps the bar
  await expect(bar).toBeVisible()
  await expect(page.getByRole('button', { name: 'Salva bozza' })).toHaveCount(0)
  // the checks are the last row of the form
  await expect(page.locator('section#post-summary')).toBeVisible()

  // the keyboard takes the lower 340 px: the bar steps aside, so it never stacks on the
  // keyboard's own bar nor covers «Dove» (prova 0.19.0, 2.2.4); back when the keyboard closes
  const keyboard = (covered: number) =>
    page.evaluate((px) => {
      const v = window.visualViewport
      if (!v) return
      Object.defineProperty(v, 'height', {
        configurable: true,
        get: () => window.innerHeight - px,
      })
      v.dispatchEvent(new Event('resize'))
    }, covered)
  await page.getByRole('textbox', { name: 'Testo comune' }).focus()
  await keyboard(340)
  await expect(bar).toBeHidden()
  // from one field to the next with the keyboard still open: the bar does not come back between
  await page.getByRole('textbox', { name: 'Nuova nota per il team' }).focus()
  await page.waitForTimeout(200)
  await expect(bar).toBeHidden()
  // the focus leaves before the keyboard has gone: the bar does not come back in the middle of
  // the page, at the keyboard's height (prova 0.21.0, D.2.2)
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await page.waitForTimeout(200)
  await expect(bar).toBeHidden()
  await keyboard(0)
  await expect(bar).toBeVisible()
  await expect(bar.locator('[data-schedule]')).toBeVisible()
})

test('on an iPhone «Inserisci» and its menu leave the focus in the text: the keyboard stays open (prova 0.21.0, D.2.3)', async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-light', 'one phone is enough: the same code')
  const iphone = await browser.newContext({
    ...devices['iPhone 15'],
    baseURL: process.env.E2E_BASE_URL ?? '',
    serviceWorkers: 'block',
  })
  const page = await iphone.newPage()
  const { org, client } = await clientWithFiles(page)
  const made = await page.request.post(
    `/api/v1/orgs/${org}/workspaces/${client.id}/caption-templates`,
    {
      headers: { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' },
      data: { kind: 'signature', name: 'Firma del forno', body: 'Forno Luce' },
    },
  )
  expect(made.ok()).toBe(true)
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const text = page.getByRole('textbox', { name: 'Testo comune' })
  await text.tap()
  await text.fill('Il pane di oggi')
  const typing = () => page.evaluate(() => document.activeElement?.id === 'post-caption-text')
  expect(await typing()).toBe(true)
  await page.getByRole('button', { name: 'Inserisci' }).tap()
  const item = page.getByRole('menuitem', { name: /Firma del forno/ })
  await expect(item).toBeVisible()
  // the menu opened without taking the focus from the text
  expect(await typing()).toBe(true)
  await item.tap()
  await expect(text).toHaveValue(/Il pane di oggi\s+Forno Luce/)
  await expect(item).toBeHidden()
  expect(await typing()).toBe(true)
  // the post's text keeps the iPhone's corrector: no spellcheck="false" on it (C.5.2)
  await expect(text).not.toHaveAttribute('spellcheck', 'false')
  await iphone.close()
})

test('«Dalla libreria» with the client’s folders: the last one again, the search in it or everywhere, «Carica» into it (D-103)', async ({
  page,
}) => {
  const { owner, org, client } = await clientWithFiles(page)
  const headers = { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' }
  const made = await page.request.post(`/api/v1/orgs/${org}/workspaces/${client.id}/folders`, {
    headers,
    data: { name: 'Novembre', parentId: null },
  })
  const novembre = ((await made.json()) as { id: string }).id
  await libraryFile(org, client.id, owner.userId, {
    kind: 'image',
    name: 'sfoglia.jpg',
    folderId: novembre,
  })
  const phone = (page.viewportSize()?.width ?? 1280) < 1024
  await page.goto(`/${org}/spazi/${client.slug}/post/nuovo`)
  const openPicker = async () => {
    if (phone) {
      await page.locator('[data-add-file]').click()
      await page.getByRole('menuitem', { name: 'Dalla libreria' }).click()
    } else await page.getByRole('button', { name: 'Dalla libreria' }).click()
    return page.getByRole('dialog', { name: 'Scegli dalla libreria' })
  }
  const files = (dialog: ReturnType<Page['getByRole']>) =>
    dialog.getByRole('list', { name: 'Scegli dalla libreria' }).getByRole('listitem')

  let dialog = await openPicker()
  await expect(files(dialog)).toHaveCount(3)
  if (phone) {
    await dialog.getByRole('combobox', { name: 'Cartella' }).click()
    await page.getByRole('option', { name: 'Novembre' }).click()
    // the path back to every file
    await expect(dialog.getByRole('navigation', { name: 'Percorso della cartella' })).toContainText(
      'Novembre',
    )
  } else await dialog.locator('[data-picker-folder="Novembre"]').click()
  await expect(files(dialog)).toHaveCount(1)
  await expect(files(dialog)).toContainText('sfoglia.jpg')
  expect((await axe(page)).violations).toEqual([])
  await dialog.getByRole('button', { name: 'Annulla' }).click()
  await expect(dialog).toHaveCount(0)

  // opened again on the same folder; the search looks in it, or in the whole client
  dialog = await openPicker()
  await expect(files(dialog)).toHaveCount(1)
  await dialog.getByRole('searchbox', { name: 'Cerca in «Novembre»' }).fill('pane')
  await expect(dialog.getByText('Nessun file da aggiungere')).toBeVisible()
  await dialog.getByRole('checkbox', { name: 'In tutto Forno Luce' }).click()
  await expect(files(dialog)).toHaveCount(1)
  await expect(files(dialog)).toContainText('pane.jpg')
  await dialog.getByRole('checkbox', { name: 'In tutto Forno Luce' }).click()
  await dialog.getByRole('searchbox', { name: 'Cerca in «Novembre»' }).fill('')

  // «Carica»: from the computer into «Novembre», and into the post
  await dialog
    .locator('[data-picker-input]')
    .setInputFiles(new URL('./fixtures/frame.jpg', import.meta.url).pathname)
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-entry]')).toHaveCount(1)
  await expect
    .poll(
      async () =>
        (
          await adminQuery<{ folder_id: string | null }>(
            "select folder_id from upload_sessions where workspace_id = $1 and original_name = 'frame.jpg'",
            [client.id],
          )
        )[0]?.folder_id ?? null,
      { timeout: 15_000 },
    )
    .toBe(novembre)
})
