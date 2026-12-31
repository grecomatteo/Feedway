import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { seed } from '@app/infrastructure/testing'
import { runMediaProcessJobs } from './support/jobs.ts'
import { addPerson, newPerson, ownAddress, signIn, E2E_PASSWORD } from './support/people.ts'
import { settled } from './support/settled.ts'

// «Condividi verso Feedway» (plan 10, Task 9): Android posts the shared files to /condividi, the
// service worker keeps them and opens the page, which uploads them into the client's library.

test.use({ baseURL: process.env.E2E_BASE_URL, serviceWorkers: 'allow' })

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname

test.beforeEach(async ({ baseURL, page }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
  await ownAddress(page)
  // Android opens a share in the installed app: the page runs standalone (Playwright cannot
  // emulate the display mode, so the media query answers as the app would)
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window)
    // a real list that always matches, so its listeners work
    window.matchMedia = (query: string) =>
      real(query.includes('display-mode: standalone') ? '(min-width: 0px)' : query)
  })
})

async function axe(page: Page) {
  await settled(page)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
}

/** What Android's share sheet does: a POST of the files to the manifest's `share_target`. */
async function shareFromGallery(page: Page, files: string[]) {
  await page.goto('/accedi')
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true)
  await page.evaluate(() => {
    const form = document.createElement('form')
    form.method = 'post'
    form.enctype = 'multipart/form-data'
    form.action = '/condividi'
    form.id = 'share'
    const input = document.createElement('input')
    input.type = 'file'
    input.name = 'files'
    input.multiple = true
    form.append(input)
    document.body.append(form)
  })
  await page.locator('#share input').setInputFiles(files)
  await page.evaluate(() => {
    ;(document.getElementById('share') as HTMLFormElement).submit()
  })
}

async function clientOf(role: 'editor' | 'viewer') {
  const owner = await newPerson(`Olga Condivide ${role}`, 'owner')
  const org = owner.organizationSlug
  const client = await seed(process.env.E2E_DATABASE_URL ?? '', (s) =>
    s.workspace(org, { name: 'Forno Luce' }),
  )
  const person = await addPerson(org, `Elia ${role}`, 'member', [{ workspaceId: client, role }])
  return { org, client, person }
}

test('two photos shared from the gallery land in the client library, then in a new post', async ({
  page,
}) => {
  const { org, person } = await clientOf('editor')
  await signIn(page.request, person)
  await shareFromGallery(page, [fixture('frame.jpg'), fixture('clip.mp4')])

  await expect(page).toHaveURL(new RegExp(`/${org}/condividi$`))
  await expect(page.getByRole('heading', { name: '2 file da caricare' })).toBeVisible()
  await expect(page.locator('[data-share-files] li')).toHaveCount(2)
  // the only client the person uploads to is already chosen
  await expect(page.locator('[data-share-client]')).toContainText('Forno Luce')
  expect((await axe(page)).violations).toEqual([])

  await page.getByRole('button', { name: 'Carica nella libreria' }).click()
  for (const name of ['frame.jpg', 'clip.mp4'])
    await expect(page.locator(`[data-share-row="${name}"]`)).toHaveAttribute(
      'data-state',
      'processing',
      { timeout: 20_000 },
    )
  // once in the upload, nothing of the share stays in the browser
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('feedway-share', 1)
            open.onsuccess = () => {
              const get = open.result.transaction('inbox').objectStore('inbox').get('latest')
              get.onsuccess = () => {
                resolve(get.result === undefined)
              }
            }
          }),
      ),
    )
    .toBe(true)

  await runMediaProcessJobs()
  for (const name of ['frame.jpg', 'clip.mp4'])
    await expect(page.locator(`[data-share-row="${name}"]`)).toHaveAttribute(
      'data-state',
      'ready',
      {
        timeout: 20_000,
      },
    )
  await expect(
    page.getByRole('heading', { name: 'Nella libreria di Forno Luce', exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  })
  expect((await axe(page)).violations).toEqual([])
  await page.getByRole('link', { name: 'Usa in un post' }).click()
  await expect(page).toHaveURL(
    /\/post\/nuovo\?file=[^,&]+%2C[^,&]+|\/post\/nuovo\?file=[^&]+,[^&]+/,
  )
})

test('with two clients, «Carica nella libreria» waits for one and says so', async ({ page }) => {
  const owner = await newPerson('Olga Due Clienti', 'owner')
  const org = owner.organizationSlug
  const [a, b] = await seed(process.env.E2E_DATABASE_URL ?? '', async (s) => [
    await s.workspace(org, { name: 'Forno Luce' }),
    await s.workspace(org, { name: 'Osteria Bruna' }),
  ])
  const person = await addPerson(org, 'Elia Due', 'member', [
    { workspaceId: a, role: 'editor' },
    { workspaceId: b, role: 'editor' },
  ])
  await signIn(page.request, person)
  await shareFromGallery(page, [fixture('frame.jpg')])
  await expect(page.getByRole('heading', { name: '1 file da caricare' })).toBeVisible()
  // aria-disabled, not disabled: the keyboard still reaches it, and it says what is missing
  const upload = page.getByRole('button', { name: 'Carica nella libreria' })
  await expect(upload).toHaveAttribute('aria-disabled', 'true')
  await upload.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Scegli prima il cliente in cui caricare i file.')).toBeVisible()
  await expect(page.locator('[data-share-row]')).toHaveCount(0)
  expect((await axe(page)).violations).toEqual([])
})

test('a Viewer sees no client to upload to', async ({ page }) => {
  const { person } = await clientOf('viewer')
  await signIn(page.request, person)
  await shareFromGallery(page, [fixture('frame.jpg')])
  await expect(page.getByText("Non c'è un cliente in cui puoi caricare file")).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
})

test('files posted to /condividi by a page in a tab, not by the app, are never offered', async ({
  page,
}) => {
  const { person } = await clientOf('editor')
  await signIn(page.request, person)
  // the same POST, but the page runs in a browser tab: a list that never matches
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window)
    window.matchMedia = (query: string) =>
      real(query.includes('display-mode: standalone') ? '(max-width: 0px)' : query)
  })
  await shareFromGallery(page, [fixture('frame.jpg')])
  await expect(page.getByText('Niente da caricare')).toBeVisible()
  await expect(page.locator('[data-share-files]')).toHaveCount(0)
})

test('signed out, the share waits through the sign-in', async ({ page }) => {
  const { org, person } = await clientOf('editor')
  await shareFromGallery(page, [fixture('frame.jpg')])
  await expect(page).toHaveURL(/\/accedi\?dopo=(%2F|\/)condividi$/)
  // the sign-in page as it is, with where to go after it
  await page.getByLabel('Email', { exact: true }).fill(person.email)
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD)
  await page.getByRole('button', { name: 'Accedi', exact: true }).click()
  await page.getByRole('button', { name: 'Non ora' }).click()
  await expect(page).toHaveURL(new RegExp(`/${org}/condividi$`))
  await expect(page.getByRole('heading', { name: '1 file da caricare' })).toBeVisible()
})
