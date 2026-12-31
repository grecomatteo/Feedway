<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { PlatformStatus } from '@app/contracts'

/**
 * Piattaforma → Stato (plan 11 Task 5, board 20): what the platform administrator opens from the
 * phone when an alarm comes. Worker, Backup, Spazio su disco, Pulizia dei media, in this order.
 * A row in order says its time and nothing else; a row that is not has the dot, the consequence
 * and the way out. One outlined button, «Fai un backup adesso». Outside any agency's panel, as
 * Email and Integrazioni (D-99).
 */
definePageMeta({ layout: 'auth', authWide: true })

const API = '/api/v1/platform/status'
/** As often as the worker beats: the page follows without a reload. */
const REFRESH_MS = 30_000
const RUNBOOK =
  'https://github.com/grecomatteo/feedway/blob/main/docs/runbooks/backup-e-ripristino.md'

const { t } = useI18n()
const { call, failure } = useApi()
const session = useSession()

useHead({ title: () => t('platformStatus.title') })

const {
  data: fresh,
  status,
  error,
  refresh,
} = useFetch<PlatformStatus>(API, {
  key: 'platform-status',
  server: false,
  lazy: true,
})
// a failed refresh empties the fetched data: the page keeps the last it read, with a note,
// rather than trading the whole status for an error on the phone of who opened it from an alarm
const data = shallowRef<PlatformStatus | null>(null)
watch(
  fresh,
  (v) => {
    if (v) data.value = v
  },
  { immediate: true },
)
const stale = computed(() => data.value !== null && error.value != null)
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') void refresh()
  }, REFRESH_MS)
})
onBeforeUnmount(() => clearInterval(timer))

const loading = computed(() => !data.value && !error.value && status.value !== 'error')
const now = computed(() => new Date(data.value?.now ?? Date.now()))
/** The server's zone: the night's jobs run at 03:10 and 04:15 there, wherever the reader is. */
const timeZone = computed(() => data.value?.timeZone ?? null)
const DAY = 86_400_000

/** «12 secondi fa», «3 minuti fa», then «oggi alle 9:31». */
function ago(at: string): string {
  const seconds = Math.max(0, Math.round((now.value.getTime() - Date.parse(at)) / 1000))
  if (seconds < 60)
    return seconds === 1
      ? t('platformStatus.ago.second')
      : t('platformStatus.ago.seconds', { n: seconds })
  const minutes = Math.round(seconds / 60)
  if (minutes < 60)
    return minutes === 1
      ? t('platformStatus.ago.minute')
      : t('platformStatus.ago.minutes', { n: minutes })
  return formatRelative(at, { sentence: true, now: now.value, timeZone: timeZone.value })
}

/** The night's jobs: «stanotte alle 03:10» for the coming night, else «domani alle …». */
function upcoming(at: string): string {
  const options = { now: now.value, timeZone: timeZone.value }
  if (isComingNight(at, options))
    return t('platformStatus.tonight', { time: formatTime(at, options) })
  return formatRelative(at, { sentence: true, ...options })
}
const past = (at: string) =>
  formatRelative(at, { sentence: true, now: now.value, timeZone: timeZone.value })
const short = (at: string) => formatShort(at, { now: now.value, timeZone: timeZone.value })
/** An instant on its own, always with its time: «ieri alle 03:12», «sab 28 nov, 03:10». */
const stamp = (when: string) => {
  const near = past(when)
  // «ieri alle 03:12» keeps its time; further back, «sab 28 nov, 03:10»
  return near.includes(':') ? near : short(when)
}

const HEALTH_TONE = { ok: 'success', late: 'warning', silent: 'danger' } as const

const backup = computed(() => data.value?.backup ?? null)
const backupDot = computed(() => {
  const state = backup.value?.state
  if (!state || state === 'ok') return null
  return {
    tone:
      state === 'failed'
        ? ('danger' as const)
        : state === 'late'
          ? ('warning' as const)
          : ('neutral' as const),
    label: t(`platformStatus.backup.state.${state}`),
  }
})
const lateExplain = computed(() => {
  const at = backup.value?.lastOk?.finishedAt
  if (!at) return null
  const days = Math.round((now.value.getTime() - Date.parse(at)) / DAY)
  return days <= 1
    ? t('platformStatus.backup.lateExplainOne')
    : t('platformStatus.backup.lateExplain', { days })
})
/** What the last good backup holds: «2,3 GB · 377 file della libreria». */
const lastOkSize = computed(() => {
  const last = backup.value?.lastOk
  if (!last) return ''
  const parts: string[] = []
  if (last.dumpBytes) parts.push(formatBytes(last.dumpBytes + (last.libraryBytes ?? 0)))
  if (last.libraryFiles) parts.push(t('platformStatus.backup.files', { n: last.libraryFiles }))
  return parts.join(' · ')
})
/** The service's row, always: in order it says its beat, as the worker's does. */
const service = computed(() => {
  const b = backup.value
  if (!b) return null
  if (b.service === null)
    return {
      tone: 'warning' as const,
      label: t('platformStatus.backup.serviceNever'),
      stopped: true,
    }
  if (b.service.health === 'ok')
    return {
      tone: null,
      label: t('platformStatus.backup.serviceOk', { when: ago(b.service.lastBeatAt) }),
      stopped: false,
    }
  return {
    tone: HEALTH_TONE[b.service.health],
    label: t('platformStatus.backup.serviceSilent', { when: ago(b.service.lastBeatAt) }),
    stopped: b.service.health === 'silent',
  }
})
/** «Versione 0.17.0» of a process, when its beat says it. */
const versionOf = (beat: { version: string | null }) =>
  beat.version ? t('platformStatus.version', { version: beat.version }) : null
/** The worker's hint: what a stopped one means, and the version it runs. */
const workerHint = (w: PlatformStatus['workers'][number]) =>
  [w.health === 'silent' ? t('platformStatus.worker.silentExplain') : null, versionOf(w)]
    .filter(Boolean)
    .join(' ') || null
const restore = computed(() => backup.value?.restoreCheck ?? null)
const RESTORE_TONE = { due: 'warning', failed: 'danger', never: 'neutral' } as const

const asked = reactive({ sending: false, done: '' as '' | 'now' | 'restore', problem: '' })
// «Richiesto» goes once the service takes the request: so does the line that announced it
watch(
  () => backup.value?.request ?? null,
  (request, before) => {
    if (request === null && before !== null) asked.done = ''
  },
)
async function askBackup(kind: 'now' | 'restore') {
  Object.assign(asked, { sending: true, done: '', problem: '' })
  try {
    await call('POST', `${API}/backup`)
    asked.done = kind
    await refresh()
  } catch (e) {
    asked.problem = failure(e).message
    void refresh()
  } finally {
    asked.sending = false
  }
}
const backupActions = computed<DropdownMenuItem[]>(() => [
  {
    label: t('platformStatus.backup.tryRestore'),
    icon: 'i-lucide-rotate-ccw',
    disabled: backup.value?.request != null || backup.value?.running != null,
    onSelect: () => void askBackup('restore'),
  },
  {
    label: t('platformStatus.backup.howToRestore'),
    icon: 'i-lucide-book-open',
    to: RUNBOOK,
    target: '_blank',
  },
])

const disks = computed(() => data.value?.disks ?? [])
const BAR = {
  ok: 'bg-(--app-neutral-dot)',
  warning: 'bg-(--app-warning-dot)',
  danger: 'bg-(--app-danger)',
} as const
const DISK_TONE = { ok: 'neutral', warning: 'warning', danger: 'danger' } as const
const diskFree = (d: PlatformStatus['disks'][number]) =>
  t('platformStatus.disk.free', {
    free: formatBytes(d.freeBytes),
    total: formatBytes(d.totalBytes),
  })
/** The same sentence as the alarm (P8). */
const diskExplain = (d: PlatformStatus['disks'][number]) =>
  d.level === 'danger'
    ? t('notify.kinds.system_disk_low.line', {
        free: formatBytes(d.freeBytes),
        total: formatBytes(d.totalBytes),
      })
    : d.level === 'warning'
      ? t('platformStatus.disk.warningExplain')
      : null

const cleanup = computed(() => data.value?.cleanup ?? null)
const cleanupDetail = computed(() => {
  const last = cleanup.value?.last
  if (!last) return t('platformStatus.cleanup.never')
  const when = past(last.finishedAt)
  return last.status === 'failed'
    ? `${when} · ${t('platformStatus.cleanup.failedExplain')}`
    : t('platformStatus.cleanup.lastValue', { when, freed: formatBytes(last.freedBytes) })
})

const home = computed(() => {
  if (session.view.value.state !== 'active') return null
  const to = session.home(session.view.value.me)
  return to === '/account' ? null : to
})
</script>

<template>
  <div class="grid gap-8">
    <div class="grid gap-1 text-center">
      <h1>{{ $t('platformStatus.title') }}</h1>
      <p class="mx-auto text-detail text-(--app-text-muted)">{{ $t('platformStatus.explain') }}</p>
    </div>

    <ListSkeleton v-if="loading" :label="$t('account.loading')" :rows="4" :action="false" />
    <LoadFailed
      v-else-if="error && !data"
      :text="$t('platformStatus.loadError')"
      @retry="() => refresh()"
    />

    <template v-else-if="data && backup && cleanup">
      <p
        v-if="stale"
        role="status"
        class="-mt-4 text-center text-detail text-(--app-warning)"
        data-testid="status-stale"
      >
        {{ $t('platformStatus.stale', { time: formatTime(data.now, { timeZone }) }) }}
      </p>
      <SettingsGroup
        :title="$t('platformStatus.worker.title')"
        :bare="data.workers.length === 0"
        data-testid="status-worker"
      >
        <ProblemList
          v-if="data.workers.length === 0"
          :label="$t('platformStatus.worker.title')"
          data-testid="worker-none"
        >
          <ProblemRow
            tone="danger"
            :title="$t('workerStatus.noneTitle')"
            :detail="$t('workerStatus.noneExplain')"
          />
        </ProblemList>
        <SettingsRow
          v-for="w in data.workers"
          :key="w.instance"
          :label="w.instance"
          inline
          :hint="workerHint(w)"
          data-testid="worker-instance"
        >
          <StatusDot
            :tone="HEALTH_TONE[w.health]"
            :label="
              w.health === 'silent'
                ? $t('platformStatus.worker.silent', { when: ago(w.lastBeatAt) })
                : $t('platformStatus.worker.lastBeat', { when: ago(w.lastBeatAt) })
            "
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup :title="$t('platformStatus.backup.title')" data-testid="status-backup">
        <template #aside>
          <StatusDot
            v-if="backupDot"
            :tone="backupDot.tone"
            :label="backupDot.label"
            data-testid="backup-state"
          />
        </template>
        <SettingsRow
          v-if="backup.lastOk && backup.lastOk.finishedAt"
          :label="$t('platformStatus.backup.lastOk')"
          inline
          data-testid="backup-last-ok"
        >
          <template #hint>
            <span v-if="lastOkSize" class="block text-detail text-(--app-text-muted)">{{
              lastOkSize
            }}</span>
            <span
              v-if="backup.state === 'late'"
              class="block text-detail text-(--app-text-muted)"
              >{{ lateExplain }}</span
            >
            <span
              v-else-if="backup.lastOk.errorCode === 'restore_check_skipped'"
              class="block text-detail text-(--app-text-muted)"
              >{{ $t('platformStatus.backup.notTested') }}</span
            >
          </template>
          <StatusDot
            v-if="backup.state === 'late'"
            tone="warning"
            :label="short(backup.lastOk.finishedAt)"
          />
          <span v-else class="text-(--app-text-muted)">{{ stamp(backup.lastOk.finishedAt) }}</span>
          <RowActions
            :name="$t('platformStatus.backup.title')"
            :label="$t('platformStatus.backup.actions')"
            :items="backupActions"
          />
        </SettingsRow>
        <SettingsRow
          v-else
          :label="$t('platformStatus.backup.never')"
          :hint="$t('platformStatus.backup.neverExplain', { when: upcoming(backup.nextAt) })"
          inline
          data-testid="backup-last-ok"
        >
          <RowActions
            :name="$t('platformStatus.backup.title')"
            :label="$t('platformStatus.backup.actions')"
            :items="backupActions"
          />
        </SettingsRow>

        <SettingsRow
          v-if="backup.lastFailed && backup.lastFailed.finishedAt"
          :label="$t('platformStatus.backup.lastFailed')"
          :hint="
            $t('platformStatus.backup.failedExplain', {
              reason: $t(
                `platformStatus.backup.reason.${backup.lastFailed.errorCode ?? 'unexpected'}`,
              ),
            })
          "
          inline
          data-testid="backup-last-failed"
        >
          <StatusDot tone="danger" :label="short(backup.lastFailed.finishedAt)" />
        </SettingsRow>

        <SettingsRow
          v-if="service"
          :label="$t('platformStatus.backup.service')"
          :hint="service.tone ? $t('platformStatus.backup.serviceExplain') : null"
          inline
          data-testid="backup-service"
        >
          <StatusDot v-if="service.tone" :tone="service.tone" :label="service.label" />
          <span v-else class="text-(--app-text-muted)">{{ service.label }}</span>
        </SettingsRow>

        <SettingsRow
          v-if="backup.running"
          :label="$t('platformStatus.backup.running')"
          :hint="$t('platformStatus.backup.runningSince', { when: past(backup.running.startedAt) })"
          inline
          data-testid="backup-running"
        />

        <SettingsRow
          v-if="backup.request"
          :label="$t('platformStatus.backup.requested')"
          :hint="
            service?.stopped
              ? $t('platformStatus.backup.requestedWaiting', {
                  when: past(backup.request.requestedAt),
                })
              : $t('platformStatus.backup.requestedAt', { when: past(backup.request.requestedAt) })
          "
          inline
          data-testid="backup-requested"
        />

        <SettingsRow
          :label="$t('platformStatus.backup.next')"
          :hint="upcoming(backup.nextAt)"
          inline
          data-testid="backup-next"
        />

        <SettingsRow
          v-if="restore"
          :label="$t('platformStatus.backup.restoreCheck')"
          inline
          data-testid="backup-restore-check"
        >
          <template v-if="restore.state !== 'ok'" #hint>
            <span class="block text-detail text-(--app-text-muted)">
              {{ $t(`platformStatus.backup.restoreExplain.${restore.state}`) }}
              <ULink :to="RUNBOOK" target="_blank" class="underline">{{
                $t('platformStatus.backup.guide')
              }}</ULink>
            </span>
          </template>
          <StatusDot
            v-if="restore.state !== 'ok'"
            :tone="RESTORE_TONE[restore.state]"
            :label="
              restore.checkedAt
                ? `${$t(`platformStatus.backup.restoreState.${restore.state}`)} · ${stamp(restore.checkedAt)}`
                : $t(`platformStatus.backup.restoreState.${restore.state}`)
            "
          />
          <span v-else-if="restore.checkedAt" class="text-(--app-text-muted)">{{
            stamp(restore.checkedAt)
          }}</span>
        </SettingsRow>

        <div
          class="flex flex-wrap items-center gap-3 border-t border-(--app-border) px-4 py-3"
          data-testid="backup-now-row"
        >
          <UButton
            color="neutral"
            variant="outline"
            :loading="asked.sending"
            :disabled="backup.request !== null || backup.running !== null"
            data-testid="backup-now"
            @click="askBackup('now')"
          >
            {{ $t('platformStatus.backup.now') }}
          </UButton>
          <p v-if="asked.done" role="status" class="text-detail text-(--app-text-muted)">
            {{
              asked.done === 'restore'
                ? $t('platformStatus.backup.tryRestoreDone')
                : $t('platformStatus.backup.nowDone')
            }}
          </p>
          <p v-if="asked.problem" role="alert" class="text-detail text-(--app-danger)">
            {{ asked.problem }}
          </p>
        </div>
      </SettingsGroup>

      <SettingsGroup :title="$t('platformStatus.disk.title')" data-testid="status-disk">
        <p v-if="disks.length === 0" class="p-4 text-detail text-(--app-text-muted)">
          {{ $t('platformStatus.disk.none') }}
        </p>
        <div
          v-for="d in disks"
          :key="d.kind"
          class="grid gap-2 border-t border-(--app-border) px-4 py-3 first:border-t-0"
          :data-level="d.level"
          data-testid="disk-row"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div class="min-w-0">
              <span v-if="d.kind !== 'shared'" class="block text-detail text-(--app-text-muted)">{{
                $t(`platformStatus.disk.kind.${d.kind}`)
              }}</span>
              <span class="font-medium">{{ diskFree(d) }}</span>
            </div>
            <StatusDot
              v-if="d.level !== 'ok'"
              :tone="DISK_TONE[d.level]"
              :label="$t('platformStatus.disk.used', { n: d.usedPercent })"
            />
            <span v-else class="text-(--app-text-muted)">{{
              $t('platformStatus.disk.used', { n: d.usedPercent })
            }}</span>
          </div>
          <div
            role="meter"
            :aria-label="
              d.kind === 'shared'
                ? $t('platformStatus.disk.title')
                : $t(`platformStatus.disk.kind.${d.kind}`)
            "
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="d.usedPercent"
            :aria-valuetext="`${$t('platformStatus.disk.used', { n: d.usedPercent })}, ${diskFree(d)}`"
            class="h-1.5 w-full overflow-hidden rounded-full bg-(--app-surface-sunken)"
          >
            <div
              class="h-full rounded-full"
              :class="BAR[d.level]"
              :style="{ width: `${Math.max(2, d.usedPercent)}%` }"
            />
          </div>
          <p v-if="diskExplain(d)" class="text-detail text-(--app-text-muted)">
            {{ diskExplain(d) }}
          </p>
          <p v-if="d.kind === 'backup'" class="text-detail text-(--app-text-muted)">
            {{ $t('platformStatus.disk.backupMeasured', { when: past(d.measuredAt) }) }}
          </p>
        </div>
      </SettingsGroup>

      <SettingsGroup :title="$t('platformStatus.cleanup.title')" data-testid="status-cleanup">
        <SettingsRow v-if="cleanup.running" :label="$t('platformStatus.cleanup.running')" inline />
        <SettingsRow
          :label="$t('platformStatus.cleanup.last')"
          :hint="cleanupDetail"
          inline
          data-testid="cleanup-last"
        >
          <StatusDot
            v-if="cleanup.last?.status === 'failed'"
            tone="warning"
            :label="$t('platformStatus.cleanup.failed')"
          />
        </SettingsRow>
        <SettingsRow
          :label="$t('platformStatus.cleanup.next')"
          :hint="upcoming(cleanup.nextAt)"
          inline
          data-testid="cleanup-next"
        />
      </SettingsGroup>
    </template>

    <div class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <UButton v-if="home" :to="home" color="neutral" variant="outline" icon="i-lucide-arrow-left">
        {{ $t('nav.agency') }}
      </UButton>
      <UButton to="/account" color="neutral" variant="outline" icon="i-lucide-settings">
        {{ $t('nav.settings') }}
      </UButton>
      <SignOutButton />
    </div>
  </div>
</template>
