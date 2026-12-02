<script setup lang="ts">
import type { WorkspaceView } from '~/composables/useOrganization'
import { dropShared, readShared, type SharedBatch } from '~~/service-worker/share-inbox'

definePageMeta({ layout: 'agency' })

/**
 * «Condividi verso Feedway» (plan 10, Task 9, choice 12): the photos and videos shared from
 * Android's gallery wait in the browser (service-worker/share-inbox.ts). The person picks a
 * client they may upload to; the panel's own upload (in pieces, resumed) puts them in the root
 * folder of its library, then «Usa in un post» opens the editor with them.
 */
const { t } = useI18n()
const { data: spaces, status: spacesStatus, refresh: reloadSpaces } = useWorkspaces()
useHead({ title: () => t('app.share.title') })

const batch = ref<SharedBatch | null>(null)
const read = ref(false)
onMounted(async () => {
  try {
    // Android opens a share in the installed app, never in a tab: files that reached the inbox
    // otherwise were posted by a page of another site, and go away unseen
    if (matchMedia('(display-mode: standalone)').matches) batch.value = await readShared(Date.now())
    else await dropShared()
  } catch {
    batch.value = null
  }
  read.value = true
})

// only where the person may upload, and not an archived client
const clients = computed(() =>
  (spaces.value?.items ?? []).filter((w) => w.archivedAt === null && usesLibrary(w)),
)
const clientId = ref<string | undefined>(undefined)
watchEffect(() => {
  const only = clients.value.length === 1 ? clients.value[0] : undefined
  if (only && clientId.value === undefined) clientId.value = only.id
})
const client = computed(() => clients.value.find((w) => w.id === clientId.value) ?? null)
const clientItems = computed(() => clients.value.map((w) => ({ label: w.name, value: w.id })))

const previews = ref<{ name: string; url: string; video: boolean }[]>([])
watch(batch, (now) => {
  for (const p of previews.value) URL.revokeObjectURL(p.url)
  previews.value = (now?.files ?? []).map((f) => ({
    name: f.name,
    url: URL.createObjectURL(f),
    video: f.type.startsWith('video/'),
  }))
})
onBeforeUnmount(() => {
  for (const p of previews.value) URL.revokeObjectURL(p.url)
})

/** The client chosen with «Carica nella libreria»: from then on ShareUpload drives the upload. */
const chosen = ref<WorkspaceView | null>(null)
// the button stays pressable (aria-disabled): without a client it says so under the field
const asked = ref(false)
function upload() {
  asked.value = true
  if (client.value && batch.value && batch.value.files.length > 0) chosen.value = client.value
}
/** The files are in the upload now: nothing of them stays in the browser's inbox. */
function started() {
  void dropShared().catch(() => undefined)
}
</script>

<template>
  <PageShell :title="$t('app.share.title')">
    <p v-if="!read || spacesStatus === 'pending' || spacesStatus === 'idle'" role="status">
      {{ $t('app.share.loading') }}
    </p>
    <EmptyState
      v-else-if="!batch || batch.files.length === 0"
      icon="i-lucide-image-off"
      :title="$t('app.share.emptyTitle')"
      :text="$t('app.share.emptyText')"
    />
    <LoadFailed
      v-else-if="spacesStatus === 'error'"
      :text="$t('app.share.loadFailed')"
      @retry="reloadSpaces()"
    />
    <EmptyState
      v-else-if="clients.length === 0"
      icon="i-lucide-lock"
      :title="$t('app.share.noClientsTitle')"
      :text="$t('app.share.noClientsText')"
    />
    <template v-else>
      <section class="flex flex-col gap-stack" aria-labelledby="share-files">
        <h2 id="share-files" class="font-semibold">
          {{ $t('app.share.files', { n: batch.files.length }, batch.files.length) }}
        </h2>
        <ul class="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8" data-share-files>
          <li
            v-for="p in previews"
            :key="p.url"
            class="relative aspect-square overflow-hidden rounded-thumb bg-(--app-surface-sunken) outline-1 -outline-offset-1 outline-black/10"
          >
            <video
              v-if="p.video"
              :src="p.url"
              muted
              playsinline
              preload="metadata"
              class="size-full object-cover"
              :aria-label="$t('app.share.preview', { name: p.name })"
            />
            <img
              v-else
              :src="p.url"
              :alt="$t('app.share.preview', { name: p.name })"
              class="size-full object-cover"
            />
            <UIcon
              v-if="p.video"
              name="i-lucide-play"
              class="absolute right-1 bottom-1 size-4 text-white drop-shadow"
              aria-hidden="true"
            />
          </li>
        </ul>
        <p v-if="batch.dropped > 0" class="text-detail text-(--app-text-muted)">
          {{ $t('app.share.dropped', { n: batch.dropped }, batch.dropped) }}
        </p>
      </section>

      <section v-if="!chosen" class="flex max-w-form flex-col gap-stack">
        <UFormField
          :label="$t('app.share.client')"
          :description="$t('app.share.uploadTo')"
          :error="asked && !client ? $t('app.share.clientMissing') : undefined"
        >
          <USelect
            v-model="clientId"
            :items="clientItems"
            :placeholder="$t('app.share.clientPlaceholder')"
            class="w-full"
            size="xl"
            icon="i-lucide-users"
            data-share-client
          />
        </UFormField>
        <UButton
          class="min-h-control justify-center self-start max-md:self-stretch"
          icon="i-lucide-upload"
          :aria-disabled="!client || undefined"
          data-share-upload
          @click="upload"
        >
          {{ $t('app.share.upload') }}
        </UButton>
      </section>
      <ShareUpload v-else :workspace="chosen" :files="batch.files" @started="started" />
    </template>
  </PageShell>
</template>
