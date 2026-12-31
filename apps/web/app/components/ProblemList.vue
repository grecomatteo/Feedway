<script setup lang="ts">
/** The surface of the `ProblemRow`s: the icon, what is wrong, the action. */
defineProps<{ label: string }>()
</script>

<template>
  <ListSurface columns="20px minmax(0, 1fr) auto" :label="label" data-problems>
    <slot />
  </ListSurface>
</template>
