<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { LibraryFile } from '~/composables/useLibrary'
import { useAgencyLibrary, type LibraryUse } from '~/composables/useAgencyLibrary'
import { DEFAULT_SIZE } from '~/composables/useLibraryView'

/**
 * «Libreria» of the agency (screen 19, Matteo 20/11): the files of every client whose library the
 * person uses, grouped by day, with the filters by type, client and use beside the search, and
 * «Carica». A file opens its detail on the right (screen 20). On the left the clients with their
 * folders, as a tree (D-103): choosing a client, there or in the filter, opens its own library
 * with its folders (`MediaLibrary`, `?spazio=<slug>`).
 */
const props = defineProps<{
  /** the clients whose library the person uses, not archived */
  clients: WorkspaceView[]
}>()
const { t } = useI18n()
const { failure } = useApi()
const org = useOrganization()
const lib = useAgencyLibrary({ workspaceId: null })
const { filter, files, counts, status } = lib
const { view, columns } = useLibraryView()
// the medium size keeps the agency's own grid of screen 19 (four columns at 1440): the menu of
// the view makes it smaller or larger (revisione 1.0, 14: «le miniature restano come oggi»)
const gridColumns = computed(() =>
  view.size === DEFAULT_SIZE ? 'repeat(auto-fill, minmax(10.5rem, 1fr))' : columns.value,
)
const route = useRoute()
const router = useRouter()

const clientOf = (id: string) => props.clients.find((c) => c.id === id) ?? null

const kindOptions = computed(() => [
  {
    value: 'all' as const,
    label: t('library.all'),
    count: counts.value.image + counts.value.video,
  },
  { value: 'image' as const, label: t('library.photos'), count: counts.value.image },
  { value: 'video' as const, label: t('library.videos'), count: counts.value.video },
])
const clientItems = computed(() => [
  { value: 'all', label: t('library.allClients') },
  ...props.clients.map((c) => ({ value: c.id, label: c.name })),
])
/** A client chosen here opens its own library, with its folders (D-103). */
const clientValue = computed({
  get: () => 'all',
  set: (v: string) => {
    const client = clientOf(v)
    if (!client) return
    const query: Record<string, string> = {}
    for (const [key, value] of Object.entries(route.query))
      if (typeof value === 'string' && !['cartella', 'profilo'].includes(key)) query[key] = value
    void router.replace({ query: { ...query, spazio: client.slug } })
  },
})
/** «Filtri» (revisione 1.0, 14): the use in the posts, out of the row of tools */
const USES: LibraryUse[] = ['all', 'any', 'scheduled', 'draft', 'unused']
const filterGroups = computed(() => [
  {
    key: 'use',
    title: t('library.inPosts.filter'),
    value: filter.use,
    items: USES.map((u) => ({
      value: u,
      label: u === 'all' ? t('library.inPosts.any') : t(`library.useFilter.${u}`),
    })),
  },
])
const isUse = (v: string): v is LibraryUse => (USES as string[]).includes(v)
function setFilter(key: string, value: string) {
  if (key === 'use' && isUse(value)) filter.use = value
}

// the groups of the day the page was opened on («Oggi», «Ieri»…)
const now = new Date()
const groups = computed(() => groupByDay(files.value, now))
const meta = (f: LibraryFile) =>
  [clientOf(f.workspaceId)?.name, formatBytes(f.sizeBytes)].filter(Boolean).join(' · ')
const thumb = (f: LibraryFile) => {
  const variant = thumbnailOf(f)
  return variant ? lib.fileUrl(f, variant) : null
}

const done = useFlash()
const problem = ref<string | null>(null)
function say(message: string) {
  problem.value = null
  done.value = message
}

// ---- the detail
const selected = ref<LibraryFile | null>(null)
const detailOpen = computed({
  get: () => selected.value !== null,
  set: (v) => {
    if (!v) selected.value = null
  },
})
const clientPath = (f: LibraryFile) =>
  `/spazi/${encodeURIComponent(clientOf(f.workspaceId)?.slug ?? '')}`
const postTo = (f: LibraryFile, postId: string) =>
  org.to(`${clientPath(f)}/post/${encodeURIComponent(postId)}`)
const newPostTo = (f: LibraryFile) =>
  org.to(`${clientPath(f)}/post/nuovo?file=${encodeURIComponent(f.id)}`)

async function saveTags(file: LibraryFile, tags: string[]) {
  try {
    const updated = await lib.saveTags(file, tags)
    if (selected.value?.id === file.id) selected.value = updated
    say(t('library.detail.tagsSaved'))
  } catch (e) {
    problem.value = failure(e).message
  }
}
async function retry(file: LibraryFile) {
  try {
    const again = await lib.retry(file)
    if (selected.value?.id === file.id) selected.value = again
    say(t('library.retried', { name: file.originalName }))
  } catch (e) {
    problem.value = failure(e).message
  }
}

// ---- delete: never for a file the server says is not deleted (D-80.4)
const deleting = ref<LibraryFile | null>(null)
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (v) => {
    if (!v) deleting.value = null
  },
})
function startDelete(file: LibraryFile) {
  if (!file.deleteBlockedBy) deleting.value = file
}
async function confirmDelete() {
  const file = deleting.value
  if (!file) return
  deleting.value = null
  done.value = null
  problem.value = null
  try {
    await lib.remove(file)
    if (selected.value?.id === file.id) selected.value = null
    uploader.value?.forgetMedia(file.id)
    say(t('library.deleted', { name: file.originalName }))
  } catch (e) {
    const f = failure(e)
    if (f.reason !== 'media_in_scheduled_post') {
      problem.value = f.message
      return
    }
    // scheduled meanwhile: the file read again says why, as if it had said so before
    const fresh = await lib.refresh(file).catch(() => null)
    if (fresh && selected.value?.id === file.id) selected.value = fresh
    problem.value = fresh?.deleteBlockedBy ? deleteBlockText(fresh.deleteBlockedBy, t) : f.message
  }
}
// ---- more files at once (prova 0.19.0, 2.3a): «Elimina» on the files chosen; moving into a
// folder is in the client's own library, where the folders are
const selection = useFileSelection(files)
const { selecting, picked } = selection
watch(selecting, (on) => {
  if (on) selected.value = null
})
watch(
  () => [filter.kind, filter.use, filter.q],
  () => selection.stop(),
)
const deletingMany = ref<LibraryFile[] | null>(null)
const deleteManyOpen = computed({
  get: () => deletingMany.value !== null,
  set: (v) => {
    if (!v) deletingMany.value = null
  },
})
const deletable = computed(() => (deletingMany.value ?? []).filter((f) => !f.deleteBlockedBy))
const deleteKept = computed(() => (deletingMany.value?.length ?? 0) - deletable.value.length)
/** What the window «Eliminare N file?» says: nothing can go, or what deleting does. */
const deleteManyText = computed(() =>
  deletable.value.length === 0
    ? t('library.selection.deleteNone')
    : t('library.selection.deleteText'),
)
function startDeleteMany() {
  if (picked.value.length > 0) deletingMany.value = picked.value
}
async function confirmDeleteMany() {
  const list = deletable.value
  deletingMany.value = null
  if (list.length === 0) return
  done.value = null
  problem.value = null
  const { done: gone, failed } = await runEach(list, (f) => lib.remove(f))
  // a file scheduled meanwhile says why when it is read again (D-80.4)
  await runEach(
    failed.filter((f) => failure(f.error).reason === 'media_in_scheduled_post'),
    (f) => lib.refresh(f.item),
  )
  if (gone.length > 0) done.value = t('library.selection.deleted', { n: gone.length }, gone.length)
  if (failed.length > 0)
    problem.value = t(
      'library.selection.notDeleted',
      { n: failed.length, reason: failure(failed[0]?.error).message },
      failed.length,
    )
  else selection.stop()
}

function fileActions(file: LibraryFile): DropdownMenuItem[][] {
  const block = file.deleteBlockedBy
  return [
    [
      {
        label: t('library.open'),
        icon: 'i-lucide-panel-right-open',
        onSelect: () => (selected.value = file),
      },
    ],
    [
      {
        label: t('library.delete'),
        icon: 'i-lucide-trash-2',
        color: 'error',
        ...(block ? { disabled: true, description: deleteBlockText(block, t) } : {}),
        onSelect: () => startDelete(file),
      },
    ],
  ]
}

// ---- «Carica»: into the client of the filter, else the person chooses one
const uploadClient = ref<WorkspaceView | null>(null)
const uploader = ref<{ choose: () => void; forgetMedia: (id: string) => void } | null>(null)
async function uploadInto(client: WorkspaceView) {
  uploadClient.value = client
  await nextTick()
  uploader.value?.choose()
}
const uploadItems = computed<DropdownMenuItem[]>(() =>
  props.clients.map((c) => ({ label: c.name, onSelect: () => void uploadInto(c) })),
)
const filteredClient = computed(() => (props.clients.length === 1 ? props.clients[0] : null))
function upload() {
  if (filteredClient.value) void uploadInto(filteredClient.value)
}
defineExpose({ upload, uploadItems, filteredClient })

async function showMore() {
  if (!(await lib.more())) problem.value = t('library.loadError')
}
const filtering = computed(
  () => filter.kind !== 'all' || filter.use !== 'all' || filter.q.trim() !== '',
)
function clearFilters() {
  Object.assign(filter, { kind: 'all', use: 'all', q: '' })
}
</script>

<template>
  <!-- with the detail open the files make room for it, so none hides under it (screen 20, B7) -->
  <div
    :data-ready="status === 'success' ? '' : undefined"
    :class="detailOpen ? 'lg:pe-[23rem]' : ''"
    class="md:grid md:grid-cols-[13.5rem_1fr] md:gap-6"
    data-library
  >
    <LibraryClientTree :clients="clients" class="max-md:hidden" />
    <div class="min-w-0">
      <div class="mb-5 flex flex-wrap items-center gap-3 max-md:gap-2" data-library-tools>
        <SegmentedFilter
          v-model="filter.kind"
          :label="$t('library.kind.label')"
          :options="kindOptions"
          class="max-md:flex max-md:w-full max-md:[&>*]:flex-1"
        />
        <USelect
          v-model="clientValue"
          :items="clientItems"
          :aria-label="$t('library.clientFilter')"
          color="neutral"
          variant="outline"
          class="w-full font-medium md:hidden"
          data-client-filter
        />
        <div class="flex min-w-0 items-center gap-2 max-md:w-full md:contents">
          <SearchField v-model="filter.q" :label="$t('library.searchAll')" class="md:max-w-52!" />
          <LibraryFilters
            :groups="filterGroups"
            :count="filter.use === 'all' ? 0 : 1"
            @change="setFilter"
            @clear="filter.use = 'all'"
          />
        </div>
        <span class="flex-1 max-md:hidden" />
        <UButton
          v-if="files.length > 0 && !selecting"
          color="neutral"
          variant="link"
          class="px-0 underline underline-offset-3 max-md:hidden"
          data-library-select
          @click="selecting = true"
          >{{ $t('library.selection.start') }}</UButton
        >
        <LibraryViewMenu v-model:view="view" class="max-md:hidden" />
        <div class="max-md:hidden">
          <UButton
            v-if="filteredClient"
            color="neutral"
            variant="outline"
            icon="i-lucide-upload"
            :label="$t('library.upload')"
            @click="upload"
          />
          <UDropdownMenu
            v-else-if="clients.length > 0"
            :items="uploadItems"
            :content="{ align: 'end' }"
          >
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-upload"
              trailing-icon="i-lucide-chevron-down"
              :label="$t('library.upload')"
              :aria-label="$t('library.uploadTo')"
            />
          </UDropdownMenu>
        </div>
      </div>

      <MediaUploader
        v-if="uploadClient"
        ref="uploader"
        :key="uploadClient.id"
        :workspace="uploadClient"
        :folder-id="null"
        @changed="lib.load()"
        @remove="startDelete"
      />

      <p v-if="done" role="status" class="mb-3 text-sm text-(--app-success)">{{ done }}</p>
      <p v-if="problem" role="alert" class="mb-3 text-sm text-(--app-danger)">{{ problem }}</p>

      <ListSkeleton
        v-if="status === 'pending' && files.length === 0"
        :label="$t('library.loading')"
        :rows="3"
      />
      <LoadFailed
        v-else-if="status === 'error'"
        :text="$t('library.loadError')"
        @retry="lib.load()"
      />
      <EmptyState
        v-else-if="files.length === 0"
        :title="filtering ? $t('library.noMatch') : $t('library.empty')"
        icon="i-lucide-images"
      >
        <UButton
          v-if="filtering"
          color="neutral"
          variant="outline"
          :label="$t('library.clearFilters')"
          @click="clearFilters"
        />
      </EmptyState>
      <template v-else>
        <!-- on a phone the row of tools is full: «Seleziona» above the files -->
        <div v-if="files.length > 0 && !selecting" class="-mt-2 mb-2 flex justify-end md:hidden">
          <UButton
            color="neutral"
            variant="link"
            class="px-0 underline underline-offset-3"
            data-library-select
            @click="selecting = true"
            >{{ $t('library.selection.start') }}</UButton
          >
        </div>
        <LibrarySelectionBar
          v-if="selecting"
          :count="picked.length"
          :all="selection.allState.value"
          @all="selection.pickAll()"
          @remove="startDeleteMany"
          @done="selection.stop()"
        />
        <section
          v-for="g in groups"
          :key="g.key"
          :aria-labelledby="`library-day-${g.key}`"
          class="mb-5"
        >
          <h2
            :id="`library-day-${g.key}`"
            class="mb-2.5 text-xs font-medium text-(--app-text-muted)"
            data-library-day
          >
            {{ g.label }}
          </h2>
          <ul
            :aria-labelledby="`library-day-${g.key}`"
            :class="
              view.layout === 'grid'
                ? 'grid grid-cols-3 gap-x-2 gap-y-4 md:grid-cols-(--library-columns) md:gap-x-4 md:gap-y-5'
                : 'grid gap-2'
            "
            :style="{ '--library-columns': gridColumns }"
            data-library-grid
          >
            <MediaTile
              v-for="f in g.files"
              :key="f.id"
              :file="f"
              :src="thumb(f)"
              :meta="meta(f)"
              :layout="view.layout"
              :actions="fileActions(f)"
              selectable
              :selecting="selecting"
              :selected="selection.isChosen(f)"
              @open="selected = f"
              @toggle="selection.toggle(f)"
              @hold="selection.hold(f)"
            />
          </ul>
        </section>
        <div v-if="lib.next.value" class="mt-2 flex justify-center">
          <UButton
            color="neutral"
            variant="outline"
            :loading="lib.loadingMore.value"
            :label="$t('library.more')"
            @click="showMore"
          />
        </div>
      </template>
    </div>

    <MediaDetail
      v-model:open="detailOpen"
      :file="selected"
      :file-url="lib.fileUrl"
      :read-only="false"
      :post-to="postTo"
      :new-post-to="newPostTo"
      :client-name="selected ? (clientOf(selected.workspaceId)?.name ?? null) : null"
      @tags="saveTags"
      @delete="startDelete"
      @retry="retry"
    />

    <!-- the windows of the redesign, as in the client's library (control 29/12) -->
    <UModal
      v-model:open="deleteManyOpen"
      :title="
        $t(
          'library.selection.deleteTitle',
          { n: deletable.length || (deletingMany?.length ?? 0) },
          deletable.length || (deletingMany?.length ?? 0),
        )
      "
      :description="deleteManyText"
      :ui="DIALOG_UI"
    >
      <template #body>
        <p class="text-(--app-text-muted)">{{ deleteManyText }}</p>
        <p
          v-if="deletable.length > 0 && deleteKept > 0"
          class="mt-3 text-sm text-(--app-text-muted)"
          data-delete-kept
        >
          {{ $t('library.selection.deleteKept', { n: deleteKept }, deleteKept) }}
        </p>
      </template>
      <template #footer>
        <UButton
          class="max-md:flex-1 max-md:justify-center"
          color="neutral"
          variant="outline"
          @click="deletingMany = null"
        >
          {{ $t('security.cancel') }}
        </UButton>
        <UButton
          v-if="deletable.length > 0"
          class="max-md:flex-1 max-md:justify-center"
          color="error"
          data-confirm-delete-many
          @click="confirmDeleteMany"
        >
          {{ $t('library.selection.deleteAction', { n: deletable.length }) }}
        </UButton>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      :title="$t('library.deleteTitle', { name: deleting?.originalName ?? '' })"
      :description="$t('library.deleteText')"
      :ui="DIALOG_UI"
    >
      <template #body>
        <p class="text-(--app-text-muted)">{{ $t('library.deleteText') }}</p>
      </template>
      <template #footer>
        <UButton
          class="max-md:flex-1 max-md:justify-center"
          color="neutral"
          variant="outline"
          @click="deleting = null"
        >
          {{ $t('security.cancel') }}
        </UButton>
        <UButton class="max-md:flex-1 max-md:justify-center" color="error" @click="confirmDelete">
          {{ $t('library.delete') }}
        </UButton>
      </template>
    </UModal>
  </div>
</template>
