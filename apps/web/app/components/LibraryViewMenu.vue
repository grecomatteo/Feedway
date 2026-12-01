<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { THUMB_SIZES, type LibraryLayout } from '~/composables/useLibraryView'

/**
 * Grid or list, and the size of the thumbnails in the menu beside them (revisione 1.0, 14): the
 * slider that took a place of its own in the row is now one choice of this menu.
 */
const view = defineModel<{ layout: LibraryLayout; size: number }>('view', { required: true })
const { t } = useI18n()

const layouts = computed(() => [
  { value: 'grid' as const, icon: 'i-lucide-layout-grid', label: t('library.view.grid') },
  { value: 'list' as const, icon: 'i-lucide-layout-list', label: t('library.view.list') },
])
const sizeItems = computed<DropdownMenuItem[][]>(() => [
  [{ type: 'label', label: t('library.view.size') }],
  THUMB_SIZES.map((_, i) => ({
    label: t(`library.view.sizes.${String(i)}`),
    type: 'checkbox' as const,
    checked: view.value.size === i,
    onUpdateChecked: () => {
      view.value.size = i
      view.value.layout = 'grid'
    },
  })),
])
</script>

<template>
  <div
    role="group"
    :aria-label="$t('library.view.label')"
    class="inline-flex shrink-0 gap-0.5 rounded-control border border-(--app-border) bg-(--app-surface-sunken) p-[3px]"
    data-view-controls
  >
    <button
      v-for="o in layouts"
      :key="o.value"
      type="button"
      :aria-pressed="view.layout === o.value"
      :aria-label="o.label"
      :title="o.label"
      class="flex size-11 items-center justify-center rounded-[6px] text-(--app-text-muted) md:h-7 md:w-8"
      :class="
        view.layout === o.value
          ? 'bg-(--app-surface) text-(--app-text) shadow-[0_0_0_1px_var(--app-border)]'
          : 'hover:text-(--app-text)'
      "
      @click="view.layout = o.value"
    >
      <UIcon :name="o.icon" class="size-4" aria-hidden="true" />
    </button>
    <UDropdownMenu :items="sizeItems" :content="{ align: 'end' }">
      <button
        type="button"
        :aria-label="$t('library.view.size')"
        :title="$t('library.view.size')"
        class="flex h-11 w-8 items-center justify-center rounded-[6px] text-(--app-text-muted) hover:text-(--app-text) md:h-7 md:w-6"
        data-thumb-size
      >
        <UIcon name="i-lucide-chevron-down" class="size-4" aria-hidden="true" />
      </button>
    </UDropdownMenu>
  </div>
</template>
