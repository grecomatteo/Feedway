<script setup lang="ts">
/** The shape of a library while it loads: its tiles. Screen readers hear `label` once. */
withDefaults(defineProps<{ label: string; tiles?: number }>(), { tiles: 8 })
</script>

<template>
  <div role="status" data-tile-skeleton>
    <span class="sr-only">{{ label }}</span>
    <ul
      aria-hidden="true"
      class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5"
    >
      <li
        v-for="n in tiles"
        :key="n"
        class="rounded-card border border-(--app-border) bg-(--app-surface) p-2"
      >
        <div class="skeleton aspect-square rounded-thumb" />
        <div class="skeleton mt-2 h-4 w-3/4 rounded" />
        <div class="skeleton mt-1.5 h-3 w-1/3 rounded" />
      </li>
    </ul>
  </div>
</template>
