<script setup lang="ts">
/**
 * The head of a group inside a list (a day, a week): a grey band across the surface, 12 medium.
 * Groups never become one box each (DESIGN.md «Elenchi»). In a table it is a row of its own.
 */
import { LIST_TABLE } from '~/utils/list-context'

withDefaults(defineProps<{ level?: 3 | 4 }>(), { level: 3 })
/** null outside a `ListSurface`: a surface of its own (Oggi, the calendar) has no list roles */
const table = inject(LIST_TABLE, null)
const role = computed(() => (table === null ? undefined : table.value ? 'row' : 'listitem'))
</script>

<template>
  <div
    :role="role"
    class="border-t border-(--app-border) bg-(--app-surface-sunken) px-4 py-1.5 first:rounded-t-card first:border-t-0 max-md:px-3.5 [[data-list-head]+&]:border-t-0"
    data-list-band
  >
    <span :role="role === 'row' ? 'cell' : undefined" class="block">
      <component
        :is="`h${level}`"
        class="text-caption font-medium text-(--app-text-muted) first-letter:uppercase"
      >
        <slot />
      </component>
    </span>
  </div>
</template>
