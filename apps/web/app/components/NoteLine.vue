<script setup lang="ts">
/**
 * A note (DESIGN.md «Avvisi»): something good to know that asks for nothing. One line of 13 with
 * a grey «i», no box and no background. What asks for something is a `ProblemRow`; what an action
 * will also change is a `WarningNote` in its window.
 */
defineProps<{ text?: string }>()
</script>

<template>
  <p class="flex gap-2 text-detail text-(--app-text-muted)" data-note>
    <UIcon name="i-lucide-info" class="mt-px size-4 shrink-0" aria-hidden="true" />
    <span class="min-w-0"
      ><slot>{{ text }}</slot></span
    >
  </p>
</template>
