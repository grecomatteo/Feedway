<script setup lang="ts">
/**
 * «C'è una versione nuova · Ricarica» (plan 10, Task 8): the service worker of a new version
 * waits until the person reloads, so a page being filled in is not reloaded under them. It stays
 * until they choose «Ricarica» or close it; the next start of the app takes the new version
 * anyway. «Ricarica» moves every open tab of the panel to the new version, so the browser
 * reloads the others too (virtual:pwa-register): one version at a time talks to the server.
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
    :close-label="$t('app.later')"
    :duration="0"
    @action="pwa.updateServiceWorker(true)"
  />
</template>
