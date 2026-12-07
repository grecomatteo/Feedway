<script setup lang="ts">
/**
 * The bar of the files chosen in the library (prova 0.19.0, 2.3a), as the list's «Bozze» have:
 * «Tutti», how many, «Sposta in…» (in a client's library) and «Elimina», «Fine». On top of the
 * files and in sight while they scroll.
 */
defineProps<{
  count: number
  all: boolean | 'indeterminate'
  /** «Sposta in…»: only in a client's library, where the folders are */
  canMove?: boolean
}>()
defineEmits<{ all: []; move: []; remove: []; done: [] }>()
</script>

<template>
  <div
    class="sticky top-15 z-20 mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-(--app-border) bg-(--app-surface-sunken) px-3 py-2 shadow-1 md:top-3"
    role="toolbar"
    :aria-label="$t('library.selection.count', { n: count }, count)"
    data-library-selection
  >
    <UCheckbox
      :model-value="all"
      :label="$t('library.selection.all')"
      :ui="{ root: 'min-h-11 items-center' }"
      data-select-all
      @update:model-value="$emit('all')"
    />
    <span class="text-detail text-(--app-text-muted) tabular-nums" aria-live="polite">{{
      $t('library.selection.count', { n: count }, count)
    }}</span>
    <span class="flex-1" />
    <UButton
      v-if="canMove"
      color="neutral"
      variant="outline"
      icon="i-lucide-folder-input"
      class="min-h-control"
      :aria-disabled="count === 0 || undefined"
      data-selection-move
      @click="count > 0 && $emit('move')"
      >{{ $t('library.selection.move') }}</UButton
    >
    <UButton
      color="error"
      variant="outline"
      icon="i-lucide-trash-2"
      class="min-h-control"
      :aria-disabled="count === 0 || undefined"
      data-selection-delete
      @click="count > 0 && $emit('remove')"
      >{{ $t('library.selection.delete', { n: count }) }}</UButton
    >
    <UButton
      color="neutral"
      variant="ghost"
      class="min-h-control"
      data-selection-done
      @click="$emit('done')"
      >{{ $t('library.selection.done') }}</UButton
    >
  </div>
</template>
