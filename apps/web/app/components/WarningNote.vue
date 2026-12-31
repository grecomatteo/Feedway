<script setup lang="ts">
/**
 * The one coloured box of the panel: only inside a window, before an action that cannot be undone
 * or that changes something else too (DESIGN.md «Avvisi»). A span, so it can stand in the
 * window's description and be read when it opens.
 * The consent page of an agent is such a window.
 */
defineProps<{ text: string; title?: string }>()
</script>

<template>
  <span
    role="note"
    class="flex gap-3 rounded-control border border-(--app-warning-dot) bg-(--app-warning-soft) px-4 py-3"
  >
    <UIcon
      name="i-lucide-triangle-alert"
      class="mt-0.5 size-4 shrink-0 text-(--app-warning-dot)"
      aria-hidden="true"
    />
    <span class="min-w-0"
      ><strong v-if="title" class="block font-semibold">{{ title }}</strong
      >{{ text }}</span
    >
  </span>
</template>
