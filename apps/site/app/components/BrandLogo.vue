<script setup lang="ts">
// The horizontal logo in charcoal, white when the device is in dark mode (no class to toggle: the
// site follows `prefers-color-scheme` only).
withDefaults(defineProps<{ alt?: string }>(), { alt: '' })
</script>

<template>
  <picture>
    <source srcset="/brand/feedway-horizontal-bianco.svg" media="(prefers-color-scheme: dark)" />
    <img src="/brand/feedway-horizontal-carbone.svg" :alt="alt" width="124" height="36" />
  </picture>
</template>
