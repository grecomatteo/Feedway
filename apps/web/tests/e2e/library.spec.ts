import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { seed } from '@app/infrastructure/testing'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { libraryFile } from './support/media.ts'
import { addPerson, adminQuery, newPerson, ownAddress, signIn } from './support/people.ts'
import { storedZip } from './support/zip.ts'
import { overlaysClosed } from './support/overlays.ts'
import { settled } from './support/settled.ts'

// The library (plan 04 Task 12, spec §11.8): «Libreria» in the sidebar from Editor up, the files of
// the chosen client with folders and tags, move with «Sposta in…» and by dragging, the video
// player on the preview, «Elimina». A Viewer finds no page. On a phone it opens from the client.

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024
const grid = (page: Page) => page.getByRole('list', { name: 'Libreria' })
const tile = (page: Page, name: string) =>
  grid(page).getByRole('listitem').filter({ hasText: name })

async function fitsTheScreen(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

/** An Editor of Forno Luce, with two photos and a video in its library. */
async function editorWithLibrary(page: Page) {
  const owner = await newPerson('Olga Libreria', 'owner')
  const org = owner.organizationSlug
  const client = await seed(process.env.E2E_DATABASE_URL ?? '', (s) =>
    s.workspace(org, { name: 'Forno Luce' }),
  )
  const editor = await addPerson(org, 'Elia Editor', 'member', [
    { workspaceId: client, role: 'editor' },
  ])
  await libraryFile(org, client, editor.userId, {
    kind: 'image',
    name: 'pane-01.jpg',
    tags: ['natale'],
  })
  await libraryFile(org, client, editor.userId, {
    kind: 'image',
    name: 'cornetti.jpg',
    tags: ['colazione'],
  })
  await libraryFile(org, client, editor.userId, {
    kind: 'video',
    name: 'laboratorio.mov',
    tags: ['natale'],
  })
  await signIn(page.request, editor)
  return { org, client, editor }
}

test('«Libreria» shows the files of the clients by day, filtered by type, use and name or tag', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  const [file] = await adminQuery<{ id: string }>(
    "select id from media where workspace_id = $1 and original_name = 'cornetti.jpg'",
    [client],
  )
  await postWith(page, org, client, [file?.id ?? ''], 'draft')
  await page.goto(`/${org}`)
  if (isPhone(page)) await page.goto(`/${org}/libreria`)
  else
    await page
      .getByRole('navigation', { name: 'Navigazione principale' })
      .getByRole('link', { name: 'Libreria' })
      .click()
  await expect(page).toHaveURL(new RegExp(`/${org}/libreria`))
  await expect(page.getByRole('heading', { level: 1, name: 'Libreria' })).toBeVisible()
  const today = page.getByRole('list', { name: 'Oggi' })
  await expect(today.getByRole('listitem')).toHaveCount(3)
  const kinds = page.getByRole('group', { name: 'Tipo di file' })
  await expect(kinds.getByRole('button', { name: /Tutti/ })).toContainText('3')
  await expect(kinds.getByRole('button', { name: /Video/ })).toContainText('1')
  await expect(today.getByRole('listitem').filter({ hasText: 'cornetti.jpg' })).toContainText(
    'In una bozza',
  )
  if (!isPhone(page))
    await expect(today.getByRole('listitem').filter({ hasText: 'pane-01.jpg' })).toContainText(
      'Forno Luce',
    )
  await fitsTheScreen(page)

  await kinds.getByRole('button', { name: /Video/ }).click()
  await expect(today.getByRole('listitem')).toHaveCount(1)
  await expect(today.getByRole('listitem')).toContainText('0:18')
  await kinds.getByRole('button', { name: /Tutti/ }).click()

  // the search finds a tag too
  await page.getByRole('searchbox', { name: 'Cerca per nome o tag' }).fill('natale')
  await expect(today.getByRole('listitem')).toHaveCount(2)
  await page.getByRole('searchbox', { name: 'Cerca per nome o tag' }).fill('')
  await expect(today.getByRole('listitem')).toHaveCount(3)

  // «Nei post» is in «Filtri», beside the search (revisione 1.0, 14)
  const filters = page.locator('[data-filters-open]')
  await filters.click()
  const window = page.getByRole('dialog', { name: 'Filtri' })
  await window.getByRole('radio', { name: 'Solo in bozze' }).check()
  await window.getByRole('button', { name: 'Fatto' }).click()
  await expect(today.getByRole('listitem')).toHaveCount(1)
  await expect(today.getByRole('listitem')).toContainText('cornetti.jpg')
  await expect(filters).toHaveAccessibleName('Filtri, 1 attivo')
  // on a phone the button is the icon alone: a dot says a filter is on
  if (isPhone(page)) await expect(filters.locator('[data-filters-on]')).toBeVisible()
  await filters.click()
  await window.getByRole('button', { name: 'Togli i filtri' }).click()
  await window.getByRole('button', { name: 'Fatto' }).click()
  await expect(today.getByRole('listitem')).toHaveCount(3)

  if (!isPhone(page)) {
    // the detail open: the files make room beside it, none under it (screen 20, B7)
    await today
      .getByRole('listitem')
      .first()
      .getByRole('button', { name: /\.(jpg|mov)/ })
      .first()
      .click()
    const detail = page.getByRole('dialog')
    await expect(detail).toBeVisible()
    const panel = await detail.boundingBox()
    for (const item of await today.getByRole('listitem').all()) {
      const box = await item.boundingBox()
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(panel?.x ?? 0)
    }
    await page.keyboard.press('Escape')
    await expect(detail).toHaveCount(0)
  }

  await overlaysClosed(page)
  const results = await axe(page)
  expect(results.violations).toEqual([])
})

test('a file moves into a folder with «Sposta in…» and by dragging', async ({ page }) => {
  test.skip(isPhone(page), 'dragging is for a computer; the phone has «Sposta in…»')
  const { org, client } = await editorWithLibrary(page)
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  const folders = page.getByRole('navigation', { name: 'Cartelle' })

  await folders.getByRole('button', { name: 'Nuova cartella' }).click()
  await page.getByRole('textbox', { name: 'Nome della cartella' }).fill('Natale 2026')
  await page.getByRole('button', { name: 'Crea cartella' }).click()
  await expect(page.getByText('Cartella «Natale 2026» creata.')).toBeVisible()

  // with the button
  await tile(page, 'pane-01.jpg').getByRole('button', { name: 'Azioni per pane-01.jpg' }).click()
  await page.getByRole('menuitem', { name: 'Sposta in…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Sposta «pane-01.jpg»' })
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Natale 2026' }).click()
  await dialog.getByRole('button', { name: 'Sposta' }).click()
  await expect(page.getByText('«pane-01.jpg» spostato in «Natale 2026».')).toBeVisible()

  // by dragging onto the folder
  await tile(page, 'cornetti.jpg').dragTo(folders.locator('[data-folder="Natale 2026"]'))
  await expect(page.getByText('«cornetti.jpg» spostato in «Natale 2026».')).toBeVisible()

  await folders.locator('[data-folder="Natale 2026"]').click()
  await expect(page.getByRole('heading', { level: 2, name: 'Natale 2026' })).toBeVisible()
  await expect(grid(page).getByRole('listitem')).toHaveCount(2)
  await expect(folders.locator('[data-folder="Natale 2026"]')).toContainText('2')

  // a folder with files is deleted only with a confirmation, and its files go with it
  await page.getByRole('button', { name: 'Azioni per Natale 2026' }).click()
  await page.getByRole('menuitem', { name: 'Elimina cartella' }).click()
  const confirm = page.getByRole('dialog', { name: 'Eliminare «Natale 2026»?' })
  await expect(confirm).toContainText('Contiene 2 file.')
  await expect(confirm).toContainText('eliminati definitivamente')
  await confirm.getByRole('button', { name: 'Elimina tutto' }).click()
  await expect(page.getByText('Cartella eliminata.')).toBeVisible()
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)
  await expect(tile(page, 'pane-01.jpg')).toHaveCount(0)
})

test('every folder has its «⋯»: new folder inside, rename, move and delete (D-103)', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  const create = async (name: string) => {
    // «Nuova cartella» with its text, in the column or, on a phone, next to the menu
    await page
      .getByRole('button', { name: 'Nuova cartella', exact: true })
      .locator('visible=true')
      .click()
    await page.getByRole('textbox', { name: 'Nome della cartella' }).fill(name)
    await page.getByRole('button', { name: 'Crea cartella' }).click()
    await expect(page.getByText(`Cartella «${name}» creata.`)).toBeVisible()
  }
  await create('Novembre')
  await create('Reel')

  /** The «⋯» of a folder: in the column on a computer, next to its name once open on a phone. */
  const actions = async (name: string) => {
    if (isPhone(page)) {
      await page.getByRole('combobox', { name: 'Cartella' }).click()
      await page.getByRole('option', { name: new RegExp(`${name}$`) }).click()
      await page.getByRole('button', { name: `Azioni per ${name}` }).click()
    } else {
      const column = page.getByRole('navigation', { name: 'Cartelle' })
      await column.locator(`[data-folder="${name}"]`).hover()
      await column.getByRole('button', { name: `Azioni per la cartella ${name}` }).click()
    }
  }

  await actions('Reel')
  await page.getByRole('menuitem', { name: 'Rinomina' }).click()
  await page.getByRole('textbox', { name: 'Nome della cartella' }).fill('Reel di novembre')
  await page.getByRole('button', { name: 'Salva' }).click()
  await expect(page.getByText('Cartella rinominata.')).toBeVisible()

  await actions('Reel di novembre')
  await page.getByRole('menuitem', { name: 'Sposta…' }).click()
  const move = page.getByRole('dialog', { name: 'Sposta la cartella «Reel di novembre»' })
  await move.getByRole('combobox').click()
  // never into itself
  await expect(page.getByRole('option', { name: 'Reel di novembre' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Novembre' }).click()
  await move.getByRole('button', { name: 'Sposta' }).click()
  await expect(move).toHaveCount(0)
  // while it fades out the dialog loses its name (the folder is cleared), so `move` is gone
  // before the dialog is: axe would read the half-transparent title
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Cartella «Reel di novembre» spostata in «Novembre».')).toBeVisible()
  if (!isPhone(page))
    await expect(
      page
        .getByRole('navigation', { name: 'Cartelle' })
        .locator('[data-folder="Reel di novembre"]'),
    ).toHaveAttribute('style', /padding-left: 1\.5rem/)

  const results = await axe(page)
  expect(results.violations).toEqual([])

  await actions('Novembre')
  await page.getByRole('menuitem', { name: 'Elimina cartella' }).click()
  const confirm = page.getByRole('dialog', { name: 'Eliminare «Novembre»?' })
  await expect(confirm).toContainText('1 sottocartella')
  await confirm.getByRole('button', { name: 'Elimina tutto' }).click()
  await expect(page.getByText('Cartella eliminata.')).toBeVisible()
  await fitsTheScreen(page)
})

test('the detail plays the video, saves the tags and deletes the file', async ({ page }) => {
  const { org, client } = await editorWithLibrary(page)
  // on a phone too: the client's tab
  await page.goto(`/${org}/spazi/${client}`)
  await page
    .getByRole('navigation', { name: 'Sezioni del cliente' })
    .getByRole('link', { name: 'Libreria' })
    .click()
  await expect(page).toHaveURL(new RegExp(`/spazi/${client}/libreria$`))
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  await fitsTheScreen(page)

  await tile(page, 'laboratorio.mov')
    .getByRole('button', { name: /laboratorio\.mov/ })
    .first()
    .click()
  const detail = page.getByRole('dialog', { name: 'laboratorio.mov' })
  await expect(detail.getByText('1080 × 1920 · 0:18 · 18,4 MB')).toBeVisible()
  await detail.getByText('Dettagli tecnici').click()
  await expect(detail.getByText('Preparato per partire subito in riproduzione')).toBeVisible()
  // the player reads the preview by ranges, and plays it
  const player = detail.getByTestId('media-player')
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(2)
  await player.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true
    await v.play()
  })
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0)

  // the tags as chips, «+ Tag» opens a small field (screen 20)
  const chips = detail.getByRole('list', { name: 'Tag' })
  await expect(chips.getByRole('listitem')).toHaveText(['natale'])
  await detail.getByRole('button', { name: 'Aggiungi un tag' }).click()
  const tag = detail.getByRole('textbox', { name: 'Nuovo tag' })
  await tag.fill('Forno')
  await tag.press('Enter')
  await expect(page.getByText('Tag salvati.')).toBeVisible()
  await expect(chips.getByRole('listitem')).toHaveText(['natale', 'forno'])
  await expect(tag).toHaveCount(0)
  await expect(detail.getByRole('button', { name: 'Aggiungi un tag' })).toBeFocused()
  // «×» shows on hover (and always on a touch screen)
  await chips.getByRole('listitem').filter({ hasText: 'natale' }).hover()
  await detail.getByRole('button', { name: 'Togli il tag «natale»' }).click()
  await expect(chips.getByRole('listitem')).toHaveText(['forno'])
  // the focus stays on the tags: the next «×», then «+ Tag»
  await expect(detail.getByRole('button', { name: 'Togli il tag «forno»' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(chips).toHaveCount(0)
  await expect(detail.getByRole('button', { name: 'Aggiungi un tag' })).toBeFocused()

  const results = await axe(page)
  expect(results.violations).toEqual([])

  await detail.getByRole('button', { name: 'Elimina' }).click()
  const confirm = page.getByRole('dialog', { name: 'Eliminare «laboratorio.mov»?' })
  await confirm.getByRole('button', { name: 'Elimina' }).click()
  await expect(page.getByText('«laboratorio.mov» eliminato.')).toBeVisible()
  await expect(grid(page).getByRole('listitem')).toHaveCount(2)
  // the confirmation goes away by itself after a few seconds (prova 0.10.0, E-3)
  await expect(page.getByText('«laboratorio.mov» eliminato.')).toBeHidden({ timeout: 8_000 })
})

test('the library shows a grid with thumbnails of the chosen size, or a list, and remembers it', async ({
  page,
}) => {
  const { org, client, editor } = await editorWithLibrary(page)
  await libraryFile(org, client, editor.userId, { kind: 'image', name: 'IMG_0221.HEIC' })
  await libraryFile(org, client, editor.userId, { kind: 'image', name: 'IMG_0222.HEIC' })
  await libraryFile(org, client, editor.userId, {
    kind: 'video',
    name: 'IMG_0233.mov',
    status: 'failed',
  })
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(6)
  await fitsTheScreen(page)
  // two names alike are not cut to the same «IMG_022…»
  for (const name of ['IMG_0221.HEIC', 'IMG_0222.HEIC']) {
    const button = tile(page, name)
      .getByRole('button', { name: new RegExp(name) })
      .first()
    expect(await button.evaluate((b) => b.scrollHeight <= b.clientHeight)).toBe(true)
  }
  // the failed file says so in red
  await expect(tile(page, 'IMG_0233.mov')).toContainText('Non riuscito')

  const view = page.getByRole('group', { name: 'Vista' })
  const columns = () =>
    grid(page).evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length)
  const before = await columns()
  // the size of the thumbnails is in the menu of the view (revisione 1.0, 14)
  const size = view.getByRole('button', { name: 'Dimensione delle miniature' })
  if (isPhone(page)) {
    // a target of 44 px on a phone
    const box = await size.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
  }
  await size.click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Medie' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await page.getByRole('menuitemcheckbox', { name: 'Molto grandi' }).click()
  await expect.poll(columns).toBeLessThan(before)

  await view.getByRole('button', { name: 'Elenco' }).click()
  await expect(view.getByRole('button', { name: 'Elenco' })).toHaveAttribute('aria-pressed', 'true')
  await expect(grid(page)).toHaveAttribute('data-layout', 'list')
  // the list gives the whole name, the weight and the day
  await expect(tile(page, 'IMG_0221.HEIC')).toContainText('IMG_0221.HEIC')
  await expect(tile(page, 'IMG_0221.HEIC')).toContainText(/MB · oggi/)
  await fitsTheScreen(page)
  const results = await axe(page)
  expect(results.violations).toEqual([])

  // the choice stays in this browser
  await page.reload()
  await expect(grid(page)).toHaveAttribute('data-layout', 'list')
  await view.getByRole('button', { name: 'Griglia' }).click()
  await size.click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Molto grandi' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
})

test('a long name: one line with the dots in the grid, two in the list, whole on hover', async ({
  page,
}) => {
  const { org, client, editor } = await editorWithLibrary(page)
  const long = 'cornetti-colazione-domenica-con-cappuccino-e-brioche-calde-appena-sfornate.jpg'
  await libraryFile(org, client, editor.userId, { kind: 'image', name: long })
  await page.goto(`/${org}/spazi/${client}/libreria`)
  const view = page.getByRole('group', { name: 'Vista' })
  for (const layout of ['Griglia', 'Elenco']) {
    await view.getByRole('button', { name: layout }).click()
    const button = tile(page, long)
      .getByRole('button', { name: new RegExp(long) })
      .first()
    await expect(button).toHaveAttribute('title', long)
    const shape = await button.evaluate((b) => {
      const style = getComputedStyle(b)
      return {
        clamp: style.webkitLineClamp,
        ellipsis: style.textOverflow === 'ellipsis',
        rows: Math.round(b.clientHeight / parseFloat(style.lineHeight)),
        cut: b.scrollHeight > b.clientHeight || b.scrollWidth > b.clientWidth,
      }
    })
    // screen 19: one line in the grid; the list keeps two (D-63)
    if (layout === 'Griglia') expect(shape).toMatchObject({ ellipsis: true, rows: 1, cut: true })
    else {
      expect(shape.clamp).toBe('2')
      expect(shape.rows).toBeLessThanOrEqual(2)
    }
  }
})

test('a video that ran out of time says what to do, and «Riprova» prepares it again', async ({
  page,
}) => {
  const { org, client, editor } = await editorWithLibrary(page)
  await libraryFile(org, client, editor.userId, {
    kind: 'video',
    name: 'IMG_0233.mov',
    status: 'failed',
    failure: 'timeout',
  })
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await tile(page, 'IMG_0233.mov')
    .getByRole('button', { name: /IMG_0233\.mov/ })
    .first()
    .click()
  const detail = page.getByRole('dialog', { name: 'IMG_0233.mov' })
  await expect(detail.getByText(/esportalo in 1080p o a 30 fps/)).toBeVisible()
  await expect(detail.getByText(/cancella da solo dopo 24 ore/)).toBeVisible()
  await detail.getByRole('button', { name: 'Riprova' }).click()
  await expect(page.getByText('«IMG_0233.mov» si prepara di nuovo.')).toBeVisible()
  await expect(detail.getByRole('button', { name: 'Riprova' })).toHaveCount(0)
  await expect(detail.getByText('Anteprima in preparazione')).toBeVisible()
})

test('a Viewer sees no «Libreria» and the address gives «Pagina non trovata»', async ({ page }) => {
  const owner = await newPerson('Olga Viewer', 'owner')
  const org = owner.organizationSlug
  const client = await seed(process.env.E2E_DATABASE_URL ?? '', (s) =>
    s.workspace(org, { name: 'Orto Vivo' }),
  )
  const viewer = await addPerson(org, 'Vera Viewer', 'member', [
    { workspaceId: client, role: 'viewer' },
  ])
  await signIn(page.request, viewer)
  await page.goto(`/${org}/spazi/${client}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Orto Vivo' })).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: 'Sezioni del cliente' }).getByText('Libreria'),
  ).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Libreria' })).toHaveCount(0)
  await page.goto(`/${org}/libreria`)
  await expect(page.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible()
})

/** A post of the client with these files, written by the Editor and then put in a state. */
async function postWith(
  page: Page,
  org: string,
  client: string,
  mediaIds: string[],
  status: 'draft' | 'scheduled' | 'cancelled',
) {
  const res = await page.request.post(`/api/v1/orgs/${org}/workspaces/${client}/posts`, {
    headers: { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' },
    data: { type: 'photo', mediaIds, caption: { common: `Pane ${status}` } },
  })
  expect(res.status()).toBeLessThan(300)
  const { id } = (await res.json()) as { id: string }
  if (status !== 'draft') await setStatus(id, status)
  return id
}
/** A post scheduled, or cancelled, from elsewhere: on 10 June 2027 at 18:00 in Rome. */
const setStatus = (postId: string, status: 'scheduled' | 'cancelled') =>
  adminQuery(
    `update posts set status = $2, scheduled_at = '2027-06-10T16:00:00Z', updated_at = now(),
            scheduled_by = case when $2 = 'scheduled' then created_by end
      where id = $1`,
    [postId, status],
  )

test('the post a file is in is said the same way with every filter (D-80.7)', async ({ page }) => {
  const { org, client } = await editorWithLibrary(page)
  const [file] = await adminQuery<{ id: string }>(
    "select id from media where workspace_id = $1 and original_name = 'pane-01.jpg'",
    [client],
  )
  const id = file?.id ?? ''
  await postWith(page, org, client, [id], 'cancelled')
  await postWith(page, org, client, [id], 'scheduled')
  await postWith(page, org, client, [id], 'draft')
  await page.goto(`/${org}/spazi/${client}/libreria`)
  const label = /Nel post di gio 10 giu 2027, 18:00/
  await expect(tile(page, 'pane-01.jpg')).toContainText(label)

  const filters = page.locator('[data-filters-open]')
  const window = page.getByRole('dialog', { name: 'Filtri' })
  await filters.click()
  await window.getByRole('radio', { name: 'Solo i file nei post' }).check()
  await window.getByRole('button', { name: 'Fatto' }).click()
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)
  await expect(tile(page, 'pane-01.jpg')).toContainText(label)

  await filters.click()
  await window.getByRole('radio', { name: 'Tutti i file' }).check()
  await window.getByRole('button', { name: 'Fatto' }).click()
  await page.getByRole('searchbox', { name: 'Cerca per nome' }).fill('pane')
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)
  await expect(tile(page, 'pane-01.jpg')).toContainText(label)
})

test('the file of a scheduled post says it is not deleted, without asking first (D-80.4)', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  const [file] = await adminQuery<{ id: string }>(
    "select id from media where workspace_id = $1 and original_name = 'cornetti.jpg'",
    [client],
  )
  await postWith(page, org, client, [file?.id ?? ''], 'scheduled')
  await page.goto(`/${org}/spazi/${client}/libreria`)
  const reason = 'Non si può eliminare: è in un post programmato per gio 10 giu 2027 alle 18:00.'

  // «⋯»: the item is off, with the reason (a phone has no «⋯»: the detail has every action)
  if (!isPhone(page)) {
    await tile(page, 'cornetti.jpg')
      .getByRole('button', { name: 'Azioni per cornetti.jpg' })
      .click()
    const item = page.getByRole('menuitem', { name: /Elimina/ })
    await expect(item).toBeDisabled()
    await expect(item).toContainText(reason)
    await page.keyboard.press('Escape')
  }

  // the detail: off, the reason and the way to the post
  await tile(page, 'cornetti.jpg')
    .getByRole('button', { name: /cornetti\.jpg/ })
    .first()
    .click()
  const detail = page.getByRole('dialog', { name: 'cornetti.jpg' })
  // screen 20: no «Elimina», the reason in its place
  await expect(detail.getByRole('button', { name: 'Elimina' })).toHaveCount(0)
  await expect(detail.getByText(reason)).toBeVisible()
  await expect(
    detail.getByRole('link', { name: 'Toglilo dal post o annulla il post per eliminarlo.' }),
  ).toHaveAttribute('href', new RegExp(`/spazi/${client}/post/`))
  await expect(page.getByRole('dialog', { name: /Eliminare/ })).toHaveCount(0)
  const results = await axe(page)
  expect(results.violations).toEqual([])
})

test('a post scheduled after the page was read: the refusal says why, and the file follows', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  const [file] = await adminQuery<{ id: string }>(
    "select id from media where workspace_id = $1 and original_name = 'cornetti.jpg'",
    [client],
  )
  const post = await postWith(page, org, client, [file?.id ?? ''], 'draft')
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(tile(page, 'cornetti.jpg')).toContainText('In una bozza')

  await tile(page, 'cornetti.jpg')
    .getByRole('button', { name: /cornetti\.jpg/ })
    .first()
    .click()
  const detail = page.getByRole('dialog', { name: 'cornetti.jpg' })
  await setStatus(post, 'scheduled')
  await detail.getByRole('button', { name: 'Elimina' }).click()
  await page
    .getByRole('dialog', { name: 'Eliminare «cornetti.jpg»?' })
    .getByRole('button', { name: 'Elimina' })
    .click()
  const reason = 'Non si può eliminare: è in un post programmato per gio 10 giu 2027 alle 18:00.'
  await expect(page.getByText(reason).first()).toBeVisible()
  // the detail read again: the reason in place of «Elimina»
  await expect(detail.getByRole('button', { name: 'Elimina' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: /Eliminare/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(page.getByRole('alert').filter({ hasText: reason })).toBeVisible()
  await expect(tile(page, 'cornetti.jpg')).toContainText('Nel post di gio 10 giu 2027, 18:00')
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
})

test('one library: the clients with their folders, a client and its folder in the address (D-103)', async ({
  page,
}) => {
  // a Publisher of two clients out of three: the third never shows
  const owner = await newPerson('Olga Unita', 'owner')
  const org = owner.organizationSlug
  const url = process.env.E2E_DATABASE_URL ?? ''
  const forno = await seed(url, (s) => s.workspace(org, { name: 'Forno Luce' }))
  const osteria = await seed(url, (s) => s.workspace(org, { name: 'Osteria Bruna' }))
  await seed(url, (s) => s.workspace(org, { name: 'Gelateria Polo' }))
  const publisher = await addPerson(org, 'Pia Publisher', 'member', [
    { workspaceId: forno, role: 'publisher' },
    { workspaceId: osteria, role: 'publisher' },
  ])
  await signIn(page.request, publisher)
  const headers = { origin: new URL(process.env.E2E_BASE_URL ?? '').origin, 'x-app-request': '1' }
  const folder = async (name: string, parentId: string | null) => {
    const res = await page.request.post(`/api/v1/orgs/${org}/workspaces/${forno}/folders`, {
      headers,
      data: { name, parentId },
    })
    expect(res.status()).toBeLessThan(300)
    return ((await res.json()) as { id: string }).id
  }
  const novembre = await folder('Novembre', null)
  const reel = await folder('Reel', novembre)
  await libraryFile(org, forno, publisher.userId, {
    kind: 'video',
    name: 'sfoglia.mov',
    folderId: reel,
  })
  await libraryFile(org, forno, publisher.userId, { kind: 'image', name: 'pane.jpg' })
  await libraryFile(org, osteria, publisher.userId, { kind: 'image', name: 'sala.jpg' })

  await page.goto(`/${org}/libreria`)
  await expect(page.getByRole('list', { name: 'Oggi' }).getByRole('listitem')).toHaveCount(3)
  if (!isPhone(page)) {
    const tree = page.getByRole('navigation', { name: 'Clienti e cartelle' })
    await expect
      .poll(() =>
        tree
          .locator('[data-tree-client]')
          .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-tree-client'))),
      )
      .toEqual(['Forno Luce', 'Osteria Bruna'])
    await tree.getByRole('button', { name: 'Cartelle di Forno Luce' }).click()
    const branch = tree.getByRole('list', { name: 'Cartelle di Forno Luce' })
    await expect(branch.locator('[data-tree-folder]')).toHaveText([/Novembre/, /Reel/])
    await branch.locator('[data-tree-folder="Reel"]').click()
  } else {
    // on a phone the client from the filter, then the folder from the menu
    await page.getByRole('combobox', { name: 'Cliente' }).click()
    await expect(page.getByRole('option')).toHaveText([
      'Tutti i clienti',
      'Forno Luce',
      'Osteria Bruna',
    ])
    await page.getByRole('option', { name: 'Forno Luce' }).click()
    await page.getByRole('combobox', { name: 'Cartella' }).click()
    await page.getByRole('option', { name: /Reel$/ }).click()
  }
  // the client and the folder are in the address (the seed gives a client its id as slug), and
  // the context selector agrees
  await expect(page).toHaveURL((u) => {
    const q = new URL(u).searchParams
    return q.get('spazio') === forno && q.get('cartella') === reel
  })

  await expect(page.getByRole('heading', { level: 2, name: 'Reel' })).toBeVisible()
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)
  await expect(tile(page, 'sfoglia.mov')).toBeVisible()
  await expect(
    page.getByRole('button', { name: /^Contesto: Forno Luce/ }).locator('visible=true'),
  ).toBeVisible()
  await fitsTheScreen(page)
  const results = await axe(page)
  expect(results.violations).toEqual([])

  // the address opens it again; the client's tab is the same library
  await page.reload()
  await expect(page.getByRole('heading', { level: 2, name: 'Reel' })).toBeVisible()
  await page.goto(`/${org}/spazi/${forno}/libreria?cartella=${reel}`)
  await expect(page.getByRole('heading', { level: 2, name: 'Reel' })).toBeVisible()
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)

  // back to every client from the filter
  await page.goto(`/${org}/libreria?spazio=${forno}`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(2)
  if (isPhone(page)) {
    await page.getByRole('combobox', { name: 'Cliente' }).click()
    await page.getByRole('option', { name: 'Tutti i clienti' }).click()
  } else await page.getByRole('link', { name: 'Tutti i clienti' }).click()
  await expect(page).toHaveURL(new RegExp(`/${org}/libreria$`))
  await expect(page.getByRole('list', { name: 'Oggi' }).getByRole('listitem')).toHaveCount(3)
})

const frame = readFileSync(new URL('./fixtures/frame.jpg', import.meta.url))
const clip = readFileSync(new URL('./fixtures/clip.mp4', import.meta.url))

/** Where each upload of the client went: the file's name and its folder's, `null` for none. */
async function uploadedInto(client: string) {
  const rows = await adminQuery<{ name: string; folder: string | null }>(
    `select u.original_name as name, f.name as folder from upload_sessions u
       left join library_folders f on f.id = u.folder_id
      where u.workspace_id = $1 order by u.original_name`,
    [client],
  )
  return rows.map((r) => `${r.folder ?? '-'}/${r.name}`).sort()
}

/** «Carica» and one of its choices, with the files the computer gives. */
async function uploadFrom(page: Page, choice: string, files: string | string[]) {
  await page.locator('[data-upload-menu]').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: choice }).click()
  await (await chooser).setFiles(files)
}

test('a folder from the computer: its folders made, the files in each, what is not a photo left out (D-104)', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  const dir = mkdtempSync(join(tmpdir(), 'feedway-tree-'))
  const root = join(dir, 'novembre')
  mkdirSync(join(root, 'reel'), { recursive: true })
  mkdirSync(join(root, 'copertine'))
  writeFileSync(join(root, 'frame.jpg'), frame)
  writeFileSync(join(root, 'reel', 'clip.mp4'), clip)
  writeFileSync(join(root, 'copertine', 'copertina.jpg'), frame)
  writeFileSync(join(root, '.DS_Store'), 'x')
  writeFileSync(join(root, 'appunti.txt'), 'x')

  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  await uploadFrom(page, 'Carica una cartella', root)

  const dialog = page.getByRole('dialog', { name: 'Carica una cartella' })
  await expect(dialog.locator('[data-tree-summary]')).toHaveText(
    /^Creo 3 cartelle e carico 3 file \(.+\) in cima alla libreria\.$/,
  )
  await dialog.getByText('Lascio fuori 2 file').click()
  await expect(dialog.locator('[data-tree-skipped] li')).toHaveText([
    'novembre/.DS_Store · aggiunto dal sistema',
    'novembre/appunti.txt · non è una foto né un video',
  ])
  const results = await axe(page)
  expect(results.violations).toEqual([])
  await dialog.getByRole('button', { name: 'Carica' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('3 file in caricamento.')).toBeVisible()
  await expect
    .poll(() => uploadedInto(client))
    .toEqual(['copertine/copertina.jpg', 'novembre/frame.jpg', 'reel/clip.mp4'])
  await fitsTheScreen(page)
})

test('a zip: read in the browser, the system’s files and a text left out, «Unisci» to the folder there (D-104)', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  const zipPath = join(mkdtempSync(join(tmpdir(), 'feedway-zip-')), 'novembre.zip')
  writeFileSync(
    zipPath,
    storedZip([
      { name: 'novembre/frame.jpg', data: frame },
      { name: 'novembre/reel/clip.mp4', data: clip },
      { name: '__MACOSX/novembre/._frame.jpg', data: new Uint8Array([0, 5, 22, 7]) },
      { name: 'novembre/leggimi.txt', data: new TextEncoder().encode('ciao') },
    ]),
  )

  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  // «Novembre» is there already
  await page
    .getByRole('button', { name: 'Nuova cartella', exact: true })
    .locator('visible=true')
    .click()
  await page.getByRole('textbox', { name: 'Nome della cartella' }).fill('Novembre')
  await page.getByRole('button', { name: 'Crea cartella' }).click()
  await expect(page.getByText('Cartella «Novembre» creata.')).toBeVisible()

  await uploadFrom(page, 'Carica uno zip', zipPath)
  const dialog = page.getByRole('dialog', { name: 'Carica uno zip' })
  await expect(dialog.locator('[data-tree-clash]')).toContainText(
    'C’è già una cartella «Novembre» in cima alla libreria.',
  )
  await expect(dialog.getByRole('radio', { name: 'Crea «novembre (2)» accanto' })).toBeChecked()
  await expect(dialog.locator('[data-tree-summary]')).toHaveText(/^Creo 2 cartelle e carico 2 file/)
  await dialog.getByRole('radio', { name: 'Unisci a «Novembre»' }).check()
  await expect(dialog.locator('[data-tree-summary]')).toHaveText(
    /^Creo 1 cartella e carico 2 file \(.+\) in cima alla libreria\.$/,
  )
  await dialog.getByText('Lascio fuori 2 file').click()
  await expect(dialog.locator('[data-tree-skipped] li')).toHaveText([
    '__MACOSX/novembre/._frame.jpg · aggiunto dal sistema',
    'novembre/leggimi.txt · non è una foto né un video',
  ])
  await dialog.getByRole('button', { name: 'Carica' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('2 file in caricamento.')).toBeVisible()
  await expect
    .poll(() => uploadedInto(client))
    .toEqual(['Novembre/frame.jpg', 'reel/clip.mp4'].sort())
  // one «Novembre», with «reel» inside it
  const folders = await adminQuery<{ name: string; parent: string | null }>(
    `select f.name, p.name as parent from library_folders f
       left join library_folders p on p.id = f.parent_id
      where f.workspace_id = $1 order by f.name`,
    [client],
  )
  expect(folders).toEqual([
    { name: 'Novembre', parent: null },
    { name: 'reel', parent: 'Novembre' },
  ])

  // the same zip again, «Unisci»: the files already in their folders are kept, no duplicates (D-120.2)
  const filesIn = async () =>
    (
      await adminQuery<{ name: string }>(
        `select f.name || '/' || m.original_name as name from media m
           join library_items i on i.organization_id = m.organization_id and i.media_id = m.id
           join library_folders f on f.id = i.folder_id
          where m.workspace_id = $1 and m.status <> 'deleted' order by 1`,
        [client],
      )
    ).map((r) => r.name)
  await expect.poll(filesIn).toEqual(['Novembre/frame.jpg', 'reel/clip.mp4'])
  await uploadFrom(page, 'Carica uno zip', zipPath)
  await dialog.getByRole('radio', { name: 'Unisci a «Novembre»' }).check()
  await dialog.getByRole('button', { name: 'Carica' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-upload-reused]')).toHaveCount(2, { timeout: 30_000 })
  await expect(page.locator('[data-upload-reused]').first()).toHaveText(
    'Era già nella cartella: tenuto quello, senza un doppione.',
  )
  expect(await filesIn()).toEqual(['Novembre/frame.jpg', 'reel/clip.mp4'])
})

test('a zip that climbs out of its folder is refused whole', async ({ page }) => {
  const { org, client } = await editorWithLibrary(page)
  const zipPath = join(mkdtempSync(join(tmpdir(), 'feedway-zip-')), 'cattivo.zip')
  writeFileSync(
    zipPath,
    storedZip([
      { name: 'ok/frame.jpg', data: frame },
      { name: '../fuori.jpg', data: frame },
    ]),
  )
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await uploadFrom(page, 'Carica uno zip', zipPath)
  const dialog = page.getByRole('dialog', { name: 'Carica uno zip' })
  await expect(dialog.getByRole('alert')).toHaveText(
    'Lo zip non si può aprire: il percorso «../fuori.jpg» esce dalla cartella. Nessun file è stato caricato.',
  )
  await expect(dialog.getByRole('button', { name: 'Carica' })).toBeDisabled()
  expect(await uploadedInto(client)).toEqual([])
})

// prova 0.19.0, 2.3a: more files at once, moved into a folder or deleted; a file a scheduled post
// keeps is left out and the confirmation says so
test('more files chosen at once are moved into a folder and deleted', async ({ page }) => {
  const { org, client } = await editorWithLibrary(page)
  const [kept] = await adminQuery<{ id: string }>(
    "select id from media where workspace_id = $1 and original_name = 'laboratorio.mov'",
    [client],
  )
  await postWith(page, org, client, [kept?.id ?? ''], 'scheduled')
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  await page.locator('[data-new-folder]:visible').first().click()
  await page.getByRole('textbox', { name: 'Nome della cartella' }).fill('Natale 2026')
  await page.getByRole('button', { name: 'Crea cartella' }).click()
  await expect(page.getByText('Cartella «Natale 2026» creata.')).toBeVisible()

  // «Seleziona»: a box on each file, a tap ticks it instead of opening it
  await page.getByRole('button', { name: 'Seleziona', exact: true }).click()
  const bar = page.getByRole('toolbar', { name: 'Nessun file selezionato' })
  await expect(bar).toBeVisible()
  await tile(page, 'pane-01.jpg').locator('button[title="pane-01.jpg"]').click()
  await tile(page, 'cornetti.jpg').getByRole('checkbox', { name: 'Seleziona cornetti.jpg' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const chosen = page.getByRole('toolbar', { name: '2 file selezionati' })
  await expect(chosen).toBeVisible()
  // from the top: scrolled, the sticky bar of the phone lies over the rows (axe's target size)
  await page.evaluate(() => {
    window.scrollTo(0, 0)
  })
  expect((await axe(page)).violations).toEqual([])

  await chosen.getByRole('button', { name: 'Sposta in…' }).click()
  const move = page.getByRole('dialog', { name: 'Sposta 2 file' })
  await move.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Natale 2026' }).click()
  await move.getByRole('button', { name: 'Sposta' }).click()
  await expect(page.getByText('2 file spostati in «Natale 2026».')).toBeVisible()
  await expect(page.locator('[data-library-selection]')).toHaveCount(0)
  await page.goto(`/${org}/spazi/${client}/libreria?cartella=none`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)

  // all the files: the one in a scheduled post stays, and the confirmation says so
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  await page.getByRole('button', { name: 'Seleziona', exact: true }).click()
  await page.locator('[data-select-all]').click()
  const all = page.getByRole('toolbar', { name: '3 file selezionati' })
  await all.getByRole('button', { name: 'Elimina (3)' }).click()
  const confirm = page.getByRole('dialog', { name: 'Eliminare 2 file?' })
  await expect(confirm).toContainText('Uno resta nella libreria: è in un post da pubblicare.')
  await confirm.getByRole('button', { name: 'Elimina 2 file' }).click()
  await expect(page.getByText('2 file eliminati.')).toBeVisible()
  await expect(grid(page).getByRole('listitem')).toHaveCount(1)
  await expect(tile(page, 'laboratorio.mov')).toBeVisible()
})

test('a long press on a file starts the choice on a phone', async ({ page }) => {
  test.skip(!isPhone(page), 'the long press is for a touch screen')
  const { org, client } = await editorWithLibrary(page)
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await expect(grid(page).getByRole('listitem')).toHaveCount(3)
  const target = tile(page, 'cornetti.jpg').getByRole('button', { name: /cornetti\.jpg/ })
  const box = await target.boundingBox()
  if (!box) throw new Error('no tile')
  const cdp = await page.context().newCDPSession(page)
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await page.waitForTimeout(700)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.getByRole('toolbar', { name: '1 file selezionato' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // a tap now ticks another file
  await tile(page, 'pane-01.jpg').locator('button[title="pane-01.jpg"]').tap()
  await expect(page.getByRole('toolbar', { name: '2 file selezionati' })).toBeVisible()
})

test('in «Libreria» of the agency more files chosen are deleted at once', async ({ page }) => {
  const { org } = await editorWithLibrary(page)
  await page.goto(`/${org}/libreria`)
  const today = page.getByRole('list', { name: 'Oggi' })
  await expect(today.getByRole('listitem')).toHaveCount(3)
  await page.getByRole('button', { name: 'Seleziona', exact: true }).click()
  for (const name of ['pane-01.jpg', 'cornetti.jpg'])
    await today
      .getByRole('listitem')
      .filter({ hasText: name })
      .getByRole('checkbox', { name: `Seleziona ${name}` })
      .click()
  const bar = page.getByRole('toolbar', { name: '2 file selezionati' })
  // the folders are in the client's own library: here only «Elimina»
  await expect(bar.getByRole('button', { name: 'Sposta in…' })).toHaveCount(0)
  await bar.getByRole('button', { name: 'Elimina (2)' }).click()
  await page
    .getByRole('dialog', { name: 'Eliminare 2 file?' })
    .getByRole('button', { name: 'Elimina 2 file' })
    .click()
  await expect(page.getByText('2 file eliminati.')).toBeVisible()
  await expect(today.getByRole('listitem')).toHaveCount(1)
})

test('the windows of the library are those of the redesign: «Annulla» first, a sheet on a phone (control 29/12)', async ({
  page,
}) => {
  const { org, client } = await editorWithLibrary(page)
  await page.goto(`/${org}/spazi/${client}/libreria`)
  await page.locator('[data-new-folder]:visible').first().click()
  const dialog = page.getByRole('dialog', { name: 'Nuova cartella' })
  await expect(dialog).toBeVisible()
  const buttons = dialog.locator('button').filter({ hasText: /^(Annulla|Crea cartella)$/ })
  await expect(buttons).toHaveText(['Annulla', 'Crea cartella'])
  if (isPhone(page)) {
    // from the bottom, as every window of the panel on a phone
    // measured again until the opening animation (a scale) has finished
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox()
        const bottom = (box?.y ?? 0) + (box?.height ?? 0)
        return Math.abs(bottom - (page.viewportSize()?.height ?? 0))
      })
      .toBeLessThanOrEqual(2)
  }
  await page.keyboard.type('Natale')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Cartella «Natale» creata.')).toBeVisible()
  // the window to delete it says what it does in its body, and «Elimina» is the last (the «⋯»
  // of the folders' column, on a computer)
  if (isPhone(page)) return
  await page.getByRole('button', { name: 'Azioni per la cartella Natale' }).first().click()
  await page.getByRole('menuitem', { name: 'Elimina' }).click()
  const remove = page.getByRole('dialog', { name: 'Eliminare «Natale»?' })
  await expect(remove.locator('p:not(.sr-only)', { hasText: 'La cartella è vuota.' })).toBeVisible()
  await expect(
    remove.locator('button').filter({ hasText: /^(Annulla|Elimina cartella)$/ }),
  ).toHaveText(['Annulla', 'Elimina cartella'])
})
