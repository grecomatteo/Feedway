import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { adminQuery, newPerson, ownAddress, signInWithTotp } from './support/people.ts'
import { oneAtATime } from './support/platform.ts'
import { settled } from './support/settled.ts'

// Piattaforma → Stato (plan 11 Task 5, board 20): Worker, Backup, Spazio su disco, Pulizia dei
// media. Nothing of the night runs here: the beats, the backup's runs and the clean-up's are
// written by hand. The media volume's disk is this machine's; the backup folder's is the last
// run's numbers, so a full disk is a run that saw one.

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
/** One picture per project: computer or phone, light or dark. */
const shot = (page: Page, name: string) =>
  shots
    ? page.screenshot({ path: `${shots}/${name}-${test.info().project.name}.png`, fullPage: true })
    : Promise.resolve()

const GB = 1_000_000_000

async function clean() {
  for (const table of [
    'system_heartbeats',
    'backup_requests',
    'backup_runs',
    'restore_checks',
    'maintenance_runs',
  ])
    await adminQuery(`delete from ${table}`)
}

const beat = (process: 'worker' | 'backup', instance: string, secondsAgo: number) =>
  adminQuery(
    `insert into system_heartbeats (process, instance, last_beat_at, details)
       values ($1, $2, now() - make_interval(secs => $3), $4)`,
    [process, instance, secondsAgo, JSON.stringify({ version: '0.17.0', queues: 9 })],
  )

const run = (input: {
  hoursAgo: number
  status: 'ok' | 'failed'
  errorCode?: string
  free?: number
  total?: number
}) =>
  adminQuery(
    `insert into backup_runs (id, kind, started_at, finished_at, status, error_code, dump_bytes,
                              library_bytes, library_files, verified, free_bytes, total_bytes)
     values (gen_random_uuid(), 'scheduled', now() - make_interval(hours => $1),
             now() - make_interval(hours => $1) + interval '2 minutes', $2, $3,
             1100000000, 300000000, 482, $4, $5, $6)`,
    [
      input.hoursAgo,
      input.status,
      input.errorCode ?? null,
      input.status === 'ok',
      input.free ?? null,
      input.total ?? null,
    ],
  )

async function inOrder() {
  await clean()
  await beat('worker', 'feedway-worker-1', 12)
  await beat('backup', 'feedway-backup-1', 20)
  await run({ hoursAgo: 7, status: 'ok' })
  await adminQuery(
    `insert into restore_checks (id, checked_at, status, dump_name, tables_checked)
     values (gen_random_uuid(), now() - interval '10 days', 'ok', 'feedway-x.dump.age', 14)`,
  )
  await adminQuery(
    `insert into maintenance_runs (id, started_at, finished_at, status, removed)
     values (gen_random_uuid(), now() - interval '6 hours', now() - interval '6 hours' + interval '1 minute',
             'done', '{"orphan_files":{"rows":12,"bytes":412000000},"notifications":{"rows":80}}')`,
  )
}

test('the status of the server, in order and when something is wrong', async ({ page }) => {
  test.setTimeout(120_000)
  const admin = await newPerson('Matteo Stato', 'owner')
  await adminQuery("update users set platform_role = 'admin' where id = $1", [admin.userId])
  await signInWithTotp(page.request, admin)

  await oneAtATime(async () => {
    // everything in order: the time and nothing else
    await inOrder()
    await page.goto('/piattaforma/stato')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Stato del server')
    const groups = page.locator('[data-settings-group] h2')
    await expect(groups).toHaveText(['Worker', 'Backup', 'Spazio su disco', 'Pulizia dei media'])
    await expect(page.getByTestId('worker-instance')).toContainText('ultimo battito')
    // the version the server runs (prova della 0.17.0)
    await expect(page.getByTestId('worker-instance')).toContainText('Versione 0.17.0')
    await expect(page.getByTestId('backup-state')).toHaveCount(0)
    // the backup service in order says its beat too
    await expect(page.getByTestId('backup-service')).toContainText('In funzione')
    await expect(page.getByTestId('backup-last-failed')).toHaveCount(0)
    // the size and the files are the last backup's, not the next one's
    await expect(page.getByTestId('backup-last-ok')).toContainText(
      '1,4 GB · 482 file della libreria',
    )
    await expect(page.getByTestId('backup-next')).not.toContainText('GB')
    await expect(page.getByTestId('backup-restore-check')).not.toContainText('Da fare')
    await expect(page.getByTestId('cleanup-last')).toContainText('412 MB liberati')
    await expect(page.getByTestId('cleanup-next')).toContainText('04:15')
    await expect(page.getByTestId('disk-row')).toHaveCount(1)
    expect((await axe(page)).violations).toEqual([])
    await shot(page, 'stato-in-ordine')

    // the backup three days old, written on a disk past 90%, the worker stopped
    await clean()
    await beat('worker', 'feedway-worker-1', 300)
    await beat('backup', 'feedway-backup-1', 20)
    await run({ hoursAgo: 72, status: 'ok', free: 6.4 * GB, total: 80 * GB })
    await page.reload()
    await expect(page.getByTestId('worker-instance')).toContainText('Fermo')
    await expect(page.getByTestId('backup-state')).toHaveText('In ritardo')
    await expect(page.getByTestId('backup-last-ok')).toContainText(
      'se il disco si rompe perdi i post di questi giorni',
    )
    const full = page.getByTestId('disk-row').filter({ hasText: 'Cartella dei backup' })
    await expect(full).toHaveAttribute('data-level', 'danger')
    await expect(full).toContainText('92% usato')
    // the same sentence as the alarm
    await expect(full).toContainText(
      'Restano 6,4 GB liberi su 80 GB: quando lo spazio finisce si fermano i caricamenti',
    )
    // the monthly test never made and the backup here for over a month
    await adminQuery("update backup_installation set installed_at = now() - interval '40 days'")
    await page.reload()
    await expect(page.getByTestId('backup-restore-check')).toContainText('Da fare')
    expect((await axe(page)).violations).toEqual([])
    await shot(page, 'stato-backup-in-ritardo-disco-pieno')

    // the last run failed, the service never beat: «Fai un backup adesso», once
    await clean()
    await beat('worker', 'feedway-worker-1', 5)
    await run({ hoursAgo: 30, status: 'ok' })
    await run({ hoursAgo: 6, status: 'failed', errorCode: 'encrypt_failed' })
    await page.reload()
    await expect(page.getByTestId('backup-state')).toHaveText('Non riuscito')
    await expect(page.getByTestId('backup-last-failed')).toContainText(
      'Non è riuscito a cifrare la copia',
    )
    await expect(page.getByTestId('backup-service')).toContainText('Mai partito')
    await page.getByTestId('backup-now').click()
    await expect(page.getByRole('status').filter({ hasText: 'Backup richiesto' })).toBeVisible()
    // the service never started: the request waits for it, and the row says so
    await expect(page.getByTestId('backup-requested')).toContainText(
      'il servizio di backup è fermo: la richiesta parte quando riparte',
    )
    await expect(page.getByTestId('backup-now')).toBeDisabled()
    // «⋯»: the test restore asks for the same run, the guide opens the runbook
    await page.getByRole('button', { name: 'Azioni del backup' }).click()
    await expect(page.getByRole('menuitem', { name: 'Come si ripristina' })).toHaveAttribute(
      'href',
      /backup-e-ripristino\.md$/,
    )
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    expect((await axe(page)).violations).toEqual([])
    await shot(page, 'stato-backup-non-riuscito')
    await clean()
    await adminQuery("update backup_installation set installed_at = now() - interval '10 days'")
  })
})

test('a status that cannot be read says so and offers to try again', async ({ page }) => {
  const admin = await newPerson('Matteo Stato Rotto', 'owner')
  await adminQuery("update users set platform_role = 'admin' where id = $1", [admin.userId])
  await signInWithTotp(page.request, admin)
  await page.route('**/api/v1/platform/status', (route) =>
    route.fulfill({ status: 500, body: '{"error":{"code":"INTERNAL","message":"x"}}' }),
  )
  await page.goto('/piattaforma/stato')
  await expect(page.getByText('Non siamo riusciti a caricare lo stato del server.')).toBeVisible()
  expect((await axe(page)).violations).toEqual([])
})

test('a refresh that fails keeps the status it read, with a note', async ({ page }) => {
  const admin = await newPerson('Matteo Stato Vecchio', 'owner')
  await adminQuery("update users set platform_role = 'admin' where id = $1", [admin.userId])
  await signInWithTotp(page.request, admin)
  await page.clock.install()
  await page.goto('/piattaforma/stato')
  await expect(page.getByTestId('status-worker')).toBeVisible()
  await page.route('**/api/v1/platform/status', (route) =>
    route.fulfill({ status: 500, body: '{"error":{"code":"INTERNAL","message":"x"}}' }),
  )
  await page.clock.runFor(31_000)
  await expect(page.getByTestId('status-stale')).toContainText('Non riesco ad aggiornare lo stato')
  await expect(page.getByTestId('status-worker')).toBeVisible()
  await expect(page.getByText('Non siamo riusciti a caricare lo stato del server.')).toBeHidden()
})

test('an agency’s Owner does not see the page', async ({ page }) => {
  const owner = await newPerson('Giulia Ferri', 'owner')
  await signInWithTotp(page.request, owner)
  await page.goto('/piattaforma/stato')
  await expect(page.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible()
})
