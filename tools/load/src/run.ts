import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import pg from 'pg'
import { instantToZoned } from '@app/domain'
import { createRuntime } from '@app/infrastructure'
import { readCalendar, signIn, type Session, type View } from './http.ts'
import { measureLcp } from './lcp.ts'
import {
  LOAD_PASSWORD,
  TIME_ZONE,
  WORLD,
  bulkPosts,
  createAgency,
  peakMinute,
  schedulePeak,
  templateOptions,
  uploadPhotos,
  waitForPhotos,
  type Agency,
  type PeakPost,
  type SeedEnv,
} from './seed.ts'
import {
  READ_CONCURRENCY,
  checkLcp,
  checkPublishing,
  checkReads,
  markdownReport,
  parseDockerStats,
  peaks,
  rlsCost,
  type Check,
  type ContainerPeak,
  type PublishingResult,
} from './stats.ts'

// The weekly load test (plan 11 Task 6): fills the stack's database, measures, writes
// load-results.json and load-results.md, and fails when a target is missed. Started by
// scripts/ci/load.sh against the compose stack with the VPS's limits (spec §16.6).

const run = promisify(execFile)

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback
  if (value === undefined || value === '') throw new Error(`${name} is missing`)
  return value
}

const log = (message: string) => {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`)
}

/** `docker stats` every 5 s for the stack's containers, until stopped. */
function sampleContainers(project: string | undefined): { stop(): ContainerPeak[] } {
  const samples: ContainerPeak[] = []
  if (project === undefined) return { stop: () => [] }
  let running = true
  const loop = async () => {
    while (running) {
      try {
        const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{json .}}'])
        for (const line of stdout.split('\n').filter(Boolean)) {
          const row = JSON.parse(line) as { Name: string; CPUPerc: string; MemUsage: string }
          if (row.Name.startsWith(`${project}-`)) {
            const parsed = parseDockerStats(row)
            samples.push({ ...parsed, name: parsed.name.slice(project.length + 1) })
          }
        }
      } catch {
        // a missed sample is not a failure of the test
      }
      await new Promise((resolve) => setTimeout(resolve, 5_000))
    }
  }
  void loop()
  return {
    stop() {
      running = false
      return peaks(samples)
    },
  }
}

function calendarViews(agency: Agency, now = new Date()): View[] {
  const { localDate } = instantToZoned(now, TIME_ZONE)
  const [y = 0, m = 1, d = 1] = localDate.split('-').map(Number)
  const day = (date: Date) => date.toISOString().slice(0, 10)
  const monthFrom = day(new Date(Date.UTC(y, m - 1, 1)))
  const monthTo = day(new Date(Date.UTC(y, m, 0)))
  const today = new Date(Date.UTC(y, m - 1, d))
  const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000)
  const weekFrom = day(monday)
  const weekTo = day(new Date(monday.getTime() + 6 * 86_400_000))
  const base = `/api/v1/orgs/${agency.organizationId}/calendar`
  const client = agency.workspaceIds[0] ?? ''
  return [
    {
      name: 'mese di un cliente',
      path: `${base}?from=${monthFrom}&to=${monthTo}&workspaceId=${client}`,
    },
    {
      name: 'settimana di un cliente',
      path: `${base}?from=${weekFrom}&to=${weekTo}&workspaceId=${client}`,
    },
    { name: 'mese, tutti i clienti', path: `${base}?from=${monthFrom}&to=${monthTo}` },
    { name: 'settimana, tutti i clienti', path: `${base}?from=${weekFrom}&to=${weekTo}` },
  ]
}

async function seedAgencies(seedEnv: SeedEnv, from: number, to: number): Promise<Agency[]> {
  const agencies: Agency[] = []
  for (let i = from; i < to; i += 1) agencies.push(await createAgency(seedEnv, i))
  log(`agenzie ${String(from + 1)}–${String(to)}: create; foto in lavorazione`)
  await uploadPhotos(seedEnv, agencies)
  await waitForPhotos(seedEnv, agencies)
  log('foto pronte; post del mese')
  return agencies
}

const PUBLISHED = ['published', 'verifying', 'confirmed']

/** Waits for the peak's destinations to leave «scheduled»…«publishing»; their delays. */
async function waitForPeak(
  admin: pg.Client,
  posts: readonly PeakPost[],
  at: Date,
): Promise<PublishingResult> {
  const ids = posts.map((p) => p.postId)
  const deadline = at.getTime() + 5 * 60_000
  for (;;) {
    const { rows } = await admin.query<{ status: string; published_at: Date | null }>(
      'select status, published_at from post_targets where post_id = any($1::uuid[])',
      [ids],
    )
    // `retrying` and `unknown` are still the product's to finish (the deadline bounds the wait)
    const pending = rows.filter((r) =>
      ['scheduled', 'preparing', 'ready', 'publishing', 'retrying', 'unknown'].includes(r.status),
    )
    if (pending.length === 0 || Date.now() > deadline) {
      // three minutes after publishing, the check moves a destination on to verifying/confirmed
      const out = (r: { status: string; published_at: Date | null }) =>
        PUBLISHED.includes(r.status) && r.published_at !== null
      const published = rows.filter(out)
      const notPublished: Record<string, number> = {}
      for (const r of rows) if (!out(r)) notPublished[r.status] = (notPublished[r.status] ?? 0) + 1
      return {
        destinations: rows.length,
        delaysMs: published.map((r) => (r.published_at?.getTime() ?? 0) - at.getTime()),
        notPublished,
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
}

async function main(): Promise<number> {
  const agenciesCount = Number(env('LOAD_AGENCIES', String(WORLD.agencies)))
  const readSeconds = Number(env('LOAD_READ_SECONDS', '120'))
  const capacitySeconds = Number(env('LOAD_CAPACITY_SECONDS', '60'))
  const outDir = env('LOAD_OUT_DIR', '.')
  const panelUrl = new URL(env('PANEL_URL'))
  const admin = new pg.Client({ connectionString: env('LOAD_ADMIN_URL') })
  await admin.connect()
  const runtimeUrl = env('LOAD_RUNTIME_URL')
  const mediaRoot = env('LOAD_MEDIA_ROOT')
  // the worker in the container writes next to the files written here
  process.umask(0)
  const runtime = await createRuntime(
    {
      nodeEnv: 'production',
      databaseUrl: runtimeUrl,
      encryptionKey: Buffer.from(env('APP_ENCRYPTION_KEY'), 'base64'),
      logLevel: 'warn',
      mediaRoot,
      metaMode: 'mock',
      metaGraphVersion: 'v25.0',
      metaMockUrl: env('META_MOCK_URL'),
    },
    'web',
  )
  const containers = sampleContainers(process.env.LOAD_DOCKER_PROJECT)
  const seedEnv: SeedEnv = { runtime, admin, runtimeUrl, mediaRoot }
  const checks: Check[] = []
  const notes = [
    `${String(agenciesCount)} agenzie, ${String(agenciesCount * WORLD.clientsPerAgency)} clienti, ${String(agenciesCount * WORLD.pagesPerAgency * 2)} account, ${String(agenciesCount * WORLD.clientsPerAgency * WORLD.postsPerClient)} post nel mese.`,
    'Finto Graph API con tempi di risposta stimati (lettura 250 ms, creazione 1,5 s, pubblicazione 2 s, ±20 %): le registrazioni di Meta vera non hanno i tempi.',
  ]
  try {
    // one agency: the reads with RLS over a single agency's rows
    const [first, ...noMore] = await seedAgencies(seedEnv, 0, 1)
    if (first === undefined || noMore.length > 0) throw new Error('first agency not created')
    const options = await templateOptions(seedEnv, first)
    await bulkPosts(seedEnv, first, options)
    await admin.query('analyze')
    const session: Session = await signIn(panelUrl, 'social-0@carico.test', LOAD_PASSWORD)
    const views = calendarViews(first)
    log('letture del calendario con 1 agenzia')
    const readsOne = await readCalendar(session, views, {
      concurrency: READ_CONCURRENCY.realistic,
      durationMs: Math.max(15, Math.round(readSeconds / 4)) * 1000,
    })

    const others = await seedAgencies(seedEnv, 1, agenciesCount)
    for (const agency of others) await bulkPosts(seedEnv, agency, options)
    const { rows: counted } = await admin.query<{ posts: number; targets: number }>(
      'select (select count(*) from posts)::int as posts, (select count(*) from post_targets)::int as targets',
    )
    notes.push(
      `Nel database: ${String(counted[0]?.posts)} post, ${String(counted[0]?.targets)} destinazioni.`,
    )
    await admin.query('analyze')
    log(`letture del calendario con ${String(agenciesCount)} agenzie`)
    const readsAll = await readCalendar(session, views, {
      concurrency: READ_CONCURRENCY.realistic,
      durationMs: readSeconds * 1000,
    })
    checks.push(
      ...checkReads(
        readsAll,
        `${String(agenciesCount)} agenzie, ${String(READ_CONCURRENCY.realistic)} letture in parallelo`,
      ),
    )
    const rls = rlsCost(readsOne, readsAll)
    log(`capacità: ${String(READ_CONCURRENCY.capacity)} letture in parallelo`)
    const readsCapacity = await readCalendar(session, views, {
      concurrency: READ_CONCURRENCY.capacity,
      durationMs: capacitySeconds * 1000,
    })
    const capacity = { concurrency: READ_CONCURRENCY.capacity, reads: readsCapacity }

    log('LCP su telefono lento')
    const lcp = await measureLcp(
      panelUrl,
      { email: 'social-0@carico.test', password: LOAD_PASSWORD },
      [
        { name: 'Oggi', path: `/${first.organizationId}` },
        { name: 'Calendario', path: `/${first.organizationId}/calendario` },
      ],
      {
        runs: Number(env('LOAD_LCP_RUNS', '5')),
        ...(process.env.PLAYWRIGHT_CHROMIUM_PATH !== undefined && {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
        }),
      },
    )
    checks.push(...checkLcp(lcp))

    const at = peakMinute()
    log(`picco: post programmati per le ${at.toISOString()}`)
    const peak = await schedulePeak(seedEnv, [first, ...others], at)
    if (Date.now() >= at.getTime())
      notes.push('La programmazione del picco è finita dopo il suo orario: ritardi sovrastimati.')
    const publishing = await waitForPeak(admin, peak, at)
    checks.push(checkPublishing(publishing))

    const report = {
      at: new Date().toISOString(),
      agencies: agenciesCount,
      checks,
      rls,
      capacity,
      containers: containers.stop(),
      reads: { oneAgency: readsOne, allAgencies: readsAll },
      lcp,
      publishing,
      notes,
    }
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'load-results.json'), `${JSON.stringify(report, null, 2)}\n`)
    const markdown = markdownReport(report)
    await writeFile(join(outDir, 'load-results.md'), markdown)
    console.log(markdown)
    // on a pull request the run only proves the tool: the weekly run is the one that enforces
    const enforce = process.env.LOAD_ENFORCE !== '0'
    if (!enforce) log('obiettivi non vincolanti in questa esecuzione (LOAD_ENFORCE=0)')
    return !enforce || checks.every((c) => c.passed) ? 0 : 1
  } finally {
    containers.stop()
    await within(runtime.close(), 30_000)
    await within(admin.end(), 10_000)
  }
}

/** Waits for `p`, but no longer than `ms`: a close that hangs must not hold the job. */
async function within(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await Promise.race([
    p,
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms)
    }),
  ])
  clearTimeout(timer)
}

// The first weekly run printed its report and then hung for an hour on a handle left open: the
// results are written by now, so the process ends here.
process.exit(await main())
