<script setup lang="ts">
/** A short warning inside a dialog or a page: what an action will also change. */
defineProps<{ text: string }>()
</script>

<template>
  <p
    role="note"
    class="flex gap-3 rounded-card border border-(--app-warning-dot) bg-(--app-warning-soft) px-4 py-3"
  >
    <UIcon
      name="i-lucide-triangle-alert"
      class="mt-0.5 size-4 shrink-0 text-(--app-warning-dot)"
      aria-hidden="true"
    />
    <span class="min-w-0">{{ text }}</span>
  </p>
</template>
