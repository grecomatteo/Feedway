<script setup lang="ts">
/**
 * «Filtri» of the library (revisione 1.0, 14): what is not the type and the search, so the tools
 * stay on one row. One choice per group (the use in the posts, the tag), each applied at once. A
 * window on a computer, a sheet on a phone, like the calendar's; on a phone the button is the icon
 * alone, beside the search.
 */
export interface LibraryFilterGroup {
  key: string
  title: string
  value: string
  items: { value: string; label: string }[]
}
defineProps<{ groups: LibraryFilterGroup[]; count: number }>()
const emit = defineEmits<{ change: [key: string, value: string]; clear: [] }>()
const open = ref(false)
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('calendar.filters.title')"
    :description="$t('calendar.filters.title')"
    :ui="{
      ...DIALOG_UI,
      body: 'max-h-[65vh] overflow-y-auto px-5 pt-3 pb-5 sm:px-5 sm:pt-3 sm:pb-5',
    }"
    data-library-filters
  >
    <UButton
      color="neutral"
      variant="outline"
      icon="i-lucide-sliders-horizontal"
      class="relative shrink-0 font-medium max-md:size-11 max-md:justify-center"
      :aria-label="
        count > 0
          ? $t('calendar.filters.buttonOn', { n: count }, count)
          : $t('calendar.filters.title')
      "
      data-filters-open
    >
      <span class="max-md:hidden">{{ $t('calendar.filters.title') }}</span>
      <!-- on a phone the icon alone: a dot says a filter is on -->
      <span
        v-if="count > 0"
        class="absolute top-1.5 right-1.5 size-2 rounded-full bg-(--app-text) md:hidden"
        aria-hidden="true"
        data-filters-on
      />
      <span
        v-if="count > 0"
        class="ms-0.5 h-5 min-w-5 rounded-full bg-(--app-text) px-1.5 text-center text-caption leading-5 font-semibold text-(--app-bg) tabular-nums max-md:hidden"
        aria-hidden="true"
        >{{ count }}</span
      >
    </UButton>
    <template #body>
      <div class="grid gap-5">
        <URadioGroup
          v-for="g in groups"
          :key="g.key"
          :legend="g.title"
          :model-value="g.value"
          :items="g.items"
          :ui="{ legend: 'mb-1.5 font-medium', item: 'min-h-9 items-center max-md:min-h-11' }"
          :data-filter="g.key"
          @update:model-value="(v) => emit('change', g.key, String(v))"
        />
      </div>
    </template>
    <template #footer>
      <UButton
        v-if="count > 0"
        class="me-auto max-md:flex-1 max-md:justify-center"
        color="neutral"
        variant="ghost"
        data-filters-clear
        @click="emit('clear')"
      >
        {{ $t('calendar.filters.clear') }}
      </UButton>
      <UButton
        class="max-md:flex-1 max-md:justify-center"
        color="neutral"
        variant="outline"
        @click="open = false"
      >
        {{ $t('calendar.filters.done') }}
      </UButton>
    </template>
  </UModal>
</template>
