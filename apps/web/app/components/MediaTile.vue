<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { LibraryFile } from '~/composables/useLibrary'
import type { LibraryLayout } from '~/composables/useLibraryView'

/**
 * A file in the library (screen 19): in the grid a square that never changes size while the image
 * arrives, the name on one line, the client and the size, the post that uses it after a grey dot, a video's
 * length on the picture; in the list (prova 0.10.0, E-1) a row with a small thumbnail, the whole
 * name, weight and date. A file not ready says why, a failed one in red. The whole tile opens the
 * detail; it can be dragged onto a folder, and «⋯» moves or deletes it without dragging.
 * With `selectable` (prova 0.19.0, 2.3a) a box on the picture chooses it: in sight at the pointer
 * or the keyboard, always while `selecting`, when a tap ticks the file instead of opening it. On
 * a touch screen a long press sends `hold`.
 */
const props = withDefaults(
  defineProps<{
    file: LibraryFile
    src: string | null
    actions: DropdownMenuItem[][]
    layout?: LibraryLayout
    /** under the name in the grid: «Forno Luce · 2,4 MB» (screen 19); the size when left out */
    meta?: string | null
    /** the files of the library can be chosen (a box on the picture) */
    selectable?: boolean
    selecting?: boolean
    selected?: boolean
  }>(),
  { layout: 'grid', meta: null, selectable: false, selecting: false, selected: false },
)
const emit = defineEmits<{ open: []; toggle: []; hold: [] }>()
const { t } = useI18n()

const state = computed(() => {
  const f = props.file
  if (f.status === 'failed') return { tone: 'danger' as const, label: t('library.status.failed') }
  if (f.status === 'processing' || f.status === 'uploading')
    return { tone: 'neutral' as const, label: t(`library.status.${f.status}`) }
  return null
})
/** The worker's progress, under the picture while the file is being prepared. */
const percent = computed(() =>
  props.file.status === 'processing' && props.file.progress
    ? Math.min(100, Math.max(0, Math.round(props.file.progress.percent)))
    : null,
)
const detail = computed(() => {
  const f = props.file
  if (f.kind === 'video')
    return f.durationMs === null
      ? t('library.kind.video')
      : `${t('library.kind.video')} ${formatDuration(f.durationMs)}`
  return t('library.kind.image')
})
/** In the list: weight and day of the upload, after the kind. */
const facts = computed(() =>
  [formatBytes(props.file.sizeBytes), formatRelative(props.file.createdAt, { time: false })].join(
    ' · ',
  ),
)
/** Under the name in the grid: the client and the size, or what the file is waiting for. */
const gridMeta = computed(() => props.meta ?? formatBytes(props.file.sizeBytes))
const icon = computed(() =>
  props.file.status === 'failed'
    ? 'i-lucide-file-x'
    : props.file.kind === 'video'
      ? 'i-lucide-film'
      : 'i-lucide-image',
)
/** «Nel post di oggi, 18:00», «In una bozza» (D-18, D-80.7): the use the server decided. */
const used = computed(() => mediaUseLabel(props.file.usedIn, t))
// a phone's tile is a third of the screen: «Nel post di oggi, 18:00» lost the time (UX review 11/12)
const usedShort = computed(() => mediaUseLabel(props.file.usedIn, t, new Date(), true))
const failedImage = ref(false)
watch(
  () => props.src,
  () => (failedImage.value = false),
)

function dragStart(event: DragEvent) {
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-feedway-media', props.file.id)
}

// ---- the long press: half a second still on a touch screen starts the choice
const HOLD_MS = 500
let timer: ReturnType<typeof setTimeout> | undefined
let start: { x: number; y: number } | null = null
let held = false
function down(e: PointerEvent) {
  held = false
  if (!props.selectable || props.selecting || e.pointerType !== 'touch') return
  start = { x: e.clientX, y: e.clientY }
  clearTimeout(timer)
  timer = setTimeout(() => {
    held = true
    start = null
    emit('hold')
  }, HOLD_MS)
}
function moved(e: PointerEvent) {
  // a scroll is not a press
  if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancelHold()
}
function cancelHold() {
  clearTimeout(timer)
  start = null
}
onBeforeUnmount(cancelHold)
/** The tile's button: opens the file, or ticks it while choosing. */
function press() {
  // the click after a long press does not open the file
  if (held) {
    held = false
    return
  }
  if (props.selecting) emit('toggle')
  else emit('open')
}
const pickLabel = computed(() => t('library.selection.pick', { name: props.file.originalName }))
</script>

<template>
  <!-- the grid of screen 19: the picture, the name on one line, client and size, the use after a grey dot -->
  <li
    v-if="layout === 'grid'"
    class="group relative min-w-0"
    draggable="true"
    :data-media-id="file.id"
    :data-selected="selected || undefined"
    data-layout="grid"
    @dragstart="dragStart"
    @pointerdown="down"
    @pointermove="moved"
    @pointerup="cancelHold"
    @pointercancel="cancelHold"
    @contextmenu="
      selectable && $event.pointerType === 'touch' ? $event.preventDefault() : undefined
    "
  >
    <div
      class="relative aspect-square overflow-hidden rounded-control outline-1 -outline-offset-1 outline-(--app-img-outline) transition-shadow group-focus-within:ring-2 group-focus-within:ring-(--app-focus) group-hover:shadow-[0_2px_8px_rgb(36_35_33/0.12)]"
      :class="[
        file.status === 'failed'
          ? 'bg-(--app-surface-sunken) text-(--app-danger)'
          : 'bg-(--app-surface-sunken) text-(--app-text-muted)',
        selected ? 'ring-2 ring-(--app-text) ring-offset-2 ring-offset-(--app-bg)' : '',
      ]"
      aria-hidden="true"
    >
      <img
        v-if="src && !failedImage"
        :src="src"
        alt=""
        loading="lazy"
        decoding="async"
        draggable="false"
        class="size-full object-cover"
        @error="failedImage = true"
      />
      <span v-else class="flex size-full items-center justify-center">
        <UIcon :name="icon" class="size-7" />
      </span>
      <span
        v-if="percent !== null"
        class="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-(--app-border)"
      >
        <span class="block h-full rounded-full bg-(--app-text)" :style="{ width: `${percent}%` }" />
      </span>
      <span
        v-if="file.kind === 'video' && file.status === 'ready' && file.durationMs !== null"
        class="absolute bottom-1.5 left-1.5 flex h-5 items-center gap-1 rounded-thumb bg-[rgb(20_20_20/0.72)] px-1.5 text-caption text-white tabular-nums"
      >
        <UIcon name="i-lucide-clapperboard" class="size-3" />
        {{ formatDuration(file.durationMs) }}
      </span>
    </div>
    <div class="mt-2 grid min-w-0">
      <!-- the name is the tile's button: the whole tile is its target; the whole name stays in the
           tooltip and for the screen reader -->
      <button
        type="button"
        class="truncate text-left text-detail leading-[1.125rem] font-semibold select-none after:absolute after:inset-0 after:rounded-control focus-visible:outline-none"
        :title="file.originalName"
        :tabindex="selecting ? -1 : undefined"
        :aria-hidden="selecting || undefined"
        @click="press"
      >
        <span class="sr-only">{{ $t('library.openFile', { name: '' }) }}</span>{{
          file.originalName
        }}
      </button>
      <span class="truncate text-caption text-(--app-text-muted) max-md:hidden" data-meta>
        <template v-if="state"
          >{{ state.label }}<template v-if="percent !== null"> · {{ percent }}%</template></template
        >
        <template v-else>{{ gridMeta }}</template>
      </span>
      <span
        v-if="state && state.tone === 'danger'"
        class="truncate text-caption text-(--app-danger) md:hidden"
        >{{ state.label }}</span
      >
      <!-- the use is a fact, not a link: neutral text after a small dot (revisione 1.0) -->
      <span
        v-if="used"
        class="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-(--app-text-muted)"
        data-used-in
      >
        <span class="size-1.5 shrink-0 rounded-full bg-(--app-neutral-dot)" aria-hidden="true" />
        <span class="truncate max-md:hidden">{{ used }}</span>
        <span class="truncate md:hidden" aria-hidden="true">{{ usedShort }}</span>
        <span class="sr-only md:hidden">{{ used }}</span>
      </span>
    </div>
    <!-- the box that chooses the file: at the pointer or the keyboard, always while choosing -->
    <div
      v-if="selectable"
      class="absolute top-1 left-1 z-10 flex size-11 items-center justify-center rounded-control transition-opacity"
      :class="
        selecting || selected
          ? ''
          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden'
      "
      data-tile-select
    >
      <UCheckbox
        :model-value="selected"
        :aria-label="pickLabel"
        :ui="{ base: 'size-5 bg-(--app-surface) ring-(--app-border-strong)' }"
        @update:model-value="emit('toggle')"
      />
    </div>
    <!-- «⋯» over the picture, at the pointer or the keyboard; on a touch screen the detail has
         every action -->
    <div
      v-if="!selecting"
      class="absolute top-1 right-1 z-10 rounded-control bg-(--app-surface)/90 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden"
    >
      <RowActions :name="file.originalName" :items="actions" />
    </div>
  </li>
  <li
    v-else
    class="group relative flex min-w-0 items-center gap-3 rounded-card border border-(--app-border) bg-(--app-surface) p-2 transition-shadow focus-within:ring-2 focus-within:ring-(--app-focus) hover:shadow-[0_2px_8px_rgb(36_35_33/0.12)]"
    :class="selected ? 'ring-2 ring-(--app-text)' : ''"
    draggable="true"
    :data-media-id="file.id"
    :data-selected="selected || undefined"
    data-layout="list"
    @dragstart="dragStart"
    @pointerdown="down"
    @pointermove="moved"
    @pointerup="cancelHold"
    @pointercancel="cancelHold"
    @contextmenu="
      selectable && $event.pointerType === 'touch' ? $event.preventDefault() : undefined
    "
  >
    <span
      v-if="selectable && selecting"
      class="relative z-10 flex size-11 shrink-0 items-center justify-center"
      data-tile-select
    >
      <UCheckbox
        :model-value="selected"
        :aria-label="pickLabel"
        @update:model-value="emit('toggle')"
      />
    </span>
    <div
      class="relative size-14 shrink-0 overflow-hidden rounded-control"
      :class="
        file.status === 'failed'
          ? 'bg-(--app-surface-sunken) text-(--app-danger)'
          : 'bg-(--app-surface-sunken) text-(--app-text-muted)'
      "
      aria-hidden="true"
    >
      <img
        v-if="src && !failedImage"
        :src="src"
        alt=""
        loading="lazy"
        decoding="async"
        draggable="false"
        class="size-full object-cover"
        @error="failedImage = true"
      />
      <span v-else class="flex size-full items-center justify-center">
        <UIcon :name="icon" class="size-5" />
      </span>
      <span
        v-if="percent !== null"
        class="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-(--app-border)"
      >
        <span class="block h-full rounded-full bg-(--app-text)" :style="{ width: `${percent}%` }" />
      </span>
    </div>
    <div class="flex min-w-0 flex-1 items-start gap-1">
      <div class="min-w-0 flex-1 px-0.5">
        <button
          type="button"
          class="line-clamp-2 w-full text-left text-body font-semibold select-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-card focus-visible:outline-none"
          :title="file.originalName"
          :tabindex="selecting ? -1 : undefined"
          :aria-hidden="selecting || undefined"
          @click="press"
        >
          <span class="sr-only">{{ $t('library.openFile', { name: '' }) }}</span>{{
            file.originalName
          }}
        </button>
        <p
          class="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-detail text-(--app-text-muted)"
        >
          <StatusDot v-if="state?.tone === 'danger'" :tone="state.tone" :label="state.label" />
          <span v-else-if="state" class="truncate"
            >{{ state.label }}<template v-if="percent !== null"> · {{ percent }}%</template></span
          >
          <span v-else class="truncate">{{ detail }}</span>
          <span class="truncate">{{ meta ? `${meta} · ` : '' }}{{ facts }}</span>
          <span v-if="used" class="flex min-w-0 items-center gap-1.5" data-used-in>
            <span
              class="size-1.5 shrink-0 rounded-full bg-(--app-neutral-dot)"
              aria-hidden="true"
            />
            <span class="truncate">{{ used }}</span>
          </span>
        </p>
      </div>
      <div v-if="!selecting" class="relative z-10 shrink-0">
        <RowActions :name="file.originalName" :items="actions" />
      </div>
    </div>
  </li>
</template>
