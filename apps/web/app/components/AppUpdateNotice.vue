<script setup lang="ts">
/**
 * «C'è una versione nuova · Ricarica» (plan 10, Task 8): the service worker of a new version
 * waits until the person reloads, so a page being filled in is never reloaded under them. It
 * stays until they choose; the next start of the app takes the new version anyway.
 */
const pwa = usePWA()
const open = computed({
  get: () => pwa.needRefresh,
  set: (value: boolean) => {
    if (!value) void pwa.cancelPrompt()
  },
})
</script>

<template>
  <Toast
    v-model:open="open"
    :message="$t('app.updateReady')"
    :action-label="$t('app.reload')"
    icon="i-lucide-refresh-cw"
    :duration="0"
    @action="pwa.updateServiceWorker(true)"
  />
</template>
