<script setup lang="ts">
/**
 * A row of «Da sistemare» (DESIGN.md «Avvisi»): the icon, what is wrong, why, and the one action
 * that fixes it at the end. The only shape a problem has in a page: on Oggi, in a client, in Meta.
 * Red for what did not go out or is blocked now, amber for the rest. Inside a
 * `ProblemList`.
 */
withDefaults(
  defineProps<{ title: string; detail?: string | null; tone?: 'warning' | 'danger' }>(),
  { detail: null, tone: 'warning' },
)
</script>

<template>
  <ListRow
    class="py-2 max-sm:grid-cols-[20px_minmax(0,1fr)] max-sm:items-start max-sm:py-2.5"
    :style="{ columnGap: '12px' }"
    data-problem
  >
    <UIcon
      :name="tone === 'danger' ? 'i-lucide-circle-x' : 'i-lucide-triangle-alert'"
      class="size-[18px] max-sm:mt-0.5"
      :class="tone === 'danger' ? 'text-(--app-danger)' : 'text-(--app-warning-dot)'"
      :data-tone="tone"
      aria-hidden="true"
    />
    <span class="min-w-0">
      <span class="block font-semibold">{{ title }}</span>
      <span v-if="detail" class="block text-detail text-(--app-text-muted)">{{ detail }}</span>
    </span>
    <!-- on a phone the action goes under the words: beside them it left a column of 100 px -->
    <span
      v-if="$slots.default"
      class="flex shrink-0 items-center gap-1 max-sm:col-start-2 max-sm:mt-2 max-sm:empty:hidden"
      ><slot
    /></span>
    <!-- more than one step to put it right (a day and an hour, two buttons): under the words -->
    <div v-if="$slots.below" class="col-span-2 col-start-2 pt-2 pb-1"><slot name="below" /></div>
  </ListRow>
</template>
