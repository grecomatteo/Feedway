<script setup lang="ts">
import type { UploadItem } from '~/composables/useUploads'
import type { WorkspaceView } from '~/composables/useOrganization'

/**
 * The upload of the files shared from Android (plan 10, Task 9) into the root folder of the
 * client's library, with the panel's own upload: in pieces, resumed, and going on in the corner
 * if the person moves away. When every file has arrived, «Usa in un post» opens the editor.
 */
const props = defineProps<{ workspace: WorkspaceView; files: readonly File[] }>()
const emit = defineEmits<{ started: [] }>()
const org = useOrganization()

const uploads = useUploads(props.workspace.id, { shown: true })
const keys = ref(new Set<string>())
onMounted(async () => {
  const added = await uploads.add(props.files, null)
  keys.value = new Set(added.map((i) => i.key))
  emit('started')
})

const items = computed<UploadItem[]>(() => uploads.items.value.filter((i) => keys.value.has(i.key)))
const finished = computed(
  () =>
    items.value.length > 0 &&
    items.value.every((i) => ['ready', 'failed', 'rejected', 'error'].includes(i.state)),
)
const readyIds = computed(() =>
  items.value.flatMap((i) => (i.state === 'ready' && i.media ? [i.media.id] : [])),
)
const { line, tone } = useUploadLine()

const clientPath = computed(() => org.to(`/spazi/${encodeURIComponent(props.workspace.slug)}`))
/** A post takes 10 files (D-118): the editor starts from the first ten. */
const editor = computed(() => ({
  path: `${clientPath.value}/post/nuovo`,
  query: newPostQuery({ fileIds: readyIds.value.slice(0, 10) }),
}))
</script>

<template>
  <section class="flex flex-col gap-stack" aria-labelledby="share-progress" data-share-upload>
    <h2 id="share-progress" class="font-semibold">
      {{
        finished
          ? $t('app.share.done', { client: workspace.name })
          : $t('app.share.progress', { client: workspace.name })
      }}
    </h2>
    <p class="sr-only" aria-live="polite" aria-atomic="true">
      {{ uploads.announcement.value }}
    </p>
    <ListSurface :label="$t('app.share.progress', { client: workspace.name })">
      <ListRow v-for="i in items" :key="i.key" :data-share-row="i.name" :data-state="i.state">
        <div class="col-span-full flex min-h-row min-w-0 items-center gap-2 py-2">
          <div class="flex min-w-0 flex-1 flex-col justify-center">
            <p class="truncate font-medium">{{ i.name }}</p>
            <p :class="['text-detail tabular-nums', tone(i)]">{{ line(i) }}</p>
          </div>
          <!-- the dock hides these files while this page shows them: the same actions as the library -->
          <UButton
            v-if="i.state === 'paused'"
            color="neutral"
            variant="ghost"
            icon="i-lucide-play"
            class="size-11 justify-center"
            :aria-label="$t('upload.resumeFor', { name: i.name })"
            @click="uploads.resume(i)"
          />
          <UButton
            v-if="i.state === 'error' || i.state === 'offline'"
            color="neutral"
            variant="outline"
            class="min-h-control"
            :aria-label="$t('upload.retryFor', { name: i.name })"
            @click="i.state === 'offline' ? uploads.wake(i.key) : uploads.resume(i)"
          >
            {{ i.state === 'offline' ? $t('upload.retryNow') : $t('upload.retry') }}
          </UButton>
          <UButton
            v-if="
              ['queued', 'hashing', 'uploading', 'paused', 'offline', 'error'].includes(i.state)
            "
            color="neutral"
            variant="ghost"
            icon="i-lucide-x"
            class="size-11 justify-center"
            :aria-label="$t('upload.cancelFor', { name: i.name })"
            @click="uploads.cancel(i)"
          />
        </div>
      </ListRow>
    </ListSurface>
    <div v-if="finished" class="flex flex-wrap gap-2">
      <UButton
        v-if="readyIds.length > 0"
        class="min-h-control"
        icon="i-lucide-square-pen"
        :to="editor"
      >
        {{ $t('app.share.useInPost') }}
      </UButton>
      <UButton
        class="min-h-control"
        color="neutral"
        variant="outline"
        icon="i-lucide-images"
        :to="`${clientPath}/libreria`"
      >
        {{ $t('app.share.openLibrary') }}
      </UButton>
    </div>
    <p v-if="finished && readyIds.length > 10" class="text-detail text-(--app-text-muted)">
      {{ $t('app.share.postLimit') }}
    </p>
  </section>
</template>
