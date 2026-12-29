<script setup lang="ts">
import type { DataExport, Me } from '@app/contracts'

const props = defineProps<{ me: Me | null }>()

const { t } = useI18n()
const { call, failure } = useApi()

const POLL_MS = 3000

const { data, refresh } = useFetch<{ items: DataExport[] }>('/api/v1/me/exports', {
  key: 'my-data-exports',
  server: false,
  lazy: true,
})
const latest = computed(() => data.value?.items[0] ?? null)
const preparing = computed(
  () => latest.value?.status === 'pending' || latest.value?.status === 'running',
)
const sending = ref(false)
const downloading = ref(false)
const statusEl = ref<HTMLElement | null>(null)
const problem = ref<string | null>(null)

// asking for the data and downloading it both need the password (or a passkey) again
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()
const { data: factors } = useFetch<{ passkeys: unknown[] }>('/api/v1/me/second-factor', {
  key: 'second-factor',
  server: false,
  lazy: true,
})

// while the file is being prepared the page asks again every 3 seconds, and stops after
let timer: ReturnType<typeof setTimeout> | undefined
function schedule() {
  clearTimeout(timer)
  if (preparing.value) timer = setTimeout(() => void refresh(), POLL_MS)
}
watch(latest, schedule)
onBeforeUnmount(() => clearTimeout(timer))

const when = (iso: string) => formatDate(iso, { time: true, timeZone: props.me?.timezone })

/** What the screen reader hears when the state changes. */
const announcement = computed(() => {
  switch (latest.value?.status) {
    case 'pending':
    case 'running':
      return t('dataExport.preparing')
    case 'ready':
      return t('dataExport.ready')
    case 'failed':
      return t('dataExport.failed')
    case 'expired':
      return t('dataExport.expired')
    default:
      return ''
  }
})

async function request() {
  sending.value = true
  problem.value = null
  try {
    await withReauth(async () => {
      await call('POST', '/api/v1/me/exports')
    })
    await refresh()
    // the button just used goes away while the file is prepared: focus the news instead
    await nextTick()
    statusEl.value?.focus()
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) problem.value = failure(e).message
  } finally {
    sending.value = false
  }
}

/** The file through a request of the page, so a missing confirmation opens the dialog. */
async function download(item: DataExport) {
  downloading.value = true
  problem.value = null
  try {
    await withReauth(async () => {
      const file = await fetchFile(`/api/v1/me/exports/${encodeURIComponent(item.id)}/download`)
      saveBlob(file.blob, file.filename ?? 'dati-personali.zip')
    })
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) problem.value = failure(e).message
    await refresh()
  } finally {
    downloading.value = false
  }
}
</script>

<template>
  <!-- in the settings' grammar (D-81): a row to ask for the file, a row with where it is -->
  <SettingsGroup :title="$t('dataExport.heading')">
    <SettingsRow :label="$t('dataExport.row')" :hint="$t('dataExport.explain')" inline>
      <UButton
        v-if="!preparing"
        color="neutral"
        variant="outline"
        size="sm"
        :loading="sending"
        @click="request"
      >
        {{ latest ? $t('dataExport.requestAgain') : $t('dataExport.request') }}
      </UButton>
    </SettingsRow>
    <div class="grid gap-2 border-t border-(--app-border) px-4 py-3 text-detail" data-export-state>
      <div v-if="latest" class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <ol
          v-if="preparing || latest.status === 'ready'"
          :aria-label="$t('dataExport.stepsLabel')"
          class="flex flex-wrap items-center gap-x-2"
        >
          <li
            class="flex items-center gap-1.5"
            :class="preparing ? 'font-semibold' : 'text-(--app-text-muted)'"
            :aria-current="preparing ? 'step' : undefined"
          >
            <UIcon
              :name="preparing ? 'i-lucide-loader-circle' : 'i-lucide-circle-check'"
              class="size-4"
              :class="preparing ? 'animate-spin motion-reduce:animate-none' : ''"
              aria-hidden="true"
            />
            {{ $t('dataExport.stepPreparing') }}
          </li>
          <li aria-hidden="true" class="text-detail text-(--app-text-muted)">→</li>
          <li
            class="flex items-center gap-1.5"
            :class="latest.status === 'ready' ? 'font-semibold' : 'text-(--app-text-muted)'"
            :aria-current="latest.status === 'ready' ? 'step' : undefined"
          >
            <UIcon
              :name="latest.status === 'ready' ? 'i-lucide-circle-check' : 'i-lucide-circle'"
              class="size-4"
              aria-hidden="true"
            />
            {{ $t('dataExport.stepReady') }}
          </li>
        </ol>
        <span class="text-(--app-text-muted)">
          {{ $t('dataExport.requestedAt', { date: when(latest.createdAt) }) }}
        </span>
      </div>

      <p
        ref="statusEl"
        role="status"
        aria-live="polite"
        tabindex="-1"
        class="empty:sr-only"
        :class="latest?.status === 'failed' ? 'text-(--app-danger)' : ''"
      >
        {{ announcement }}
      </p>

      <div v-if="latest?.status === 'ready'" class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-download"
          :loading="downloading"
          @click="download(latest)"
        >
          {{ $t('dataExport.download') }}
        </UButton>
        <span v-if="latest.expiresAt" class="text-(--app-text-muted)">
          {{ $t('dataExport.expires', { date: when(latest.expiresAt) }) }}
        </span>
      </div>

      <p v-if="!preparing" class="text-detail text-(--app-text-muted)">
        {{ $t('dataExport.limit') }} {{ $t('dataExport.reauth') }}
      </p>

      <p
        v-if="problem"
        role="alert"
        class="flex items-center gap-2 text-detail text-(--app-danger)"
      >
        <UIcon name="i-lucide-triangle-alert" aria-hidden="true" />
        {{ problem }}
      </p>
    </div>

    <ReauthDialog
      v-model:open="reauthOpen"
      :passkeys="factors?.passkeys.length ?? 0"
      @done="reauthDone"
    />
  </SettingsGroup>
</template>
