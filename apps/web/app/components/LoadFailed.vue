<script setup lang="ts">
/**
 * A read that failed (Task R9): one row on the surface the list would have, what did not load
 * and «Riprova» at the end, as «Da sistemare» does on Oggi. An alert, so it is heard at once.
 * Without a network it says so (prova 0.16.0, nota 7): moving between pages offline is not a
 * failure of Feedway, and once the network is back the read is tried again by itself.
 */
const props = withDefaults(defineProps<{ text: string; retry?: boolean }>(), { retry: true })
const emit = defineEmits<{ retry: [] }>()

const offline = ref(false)
const wentOffline = () => (offline.value = true)
const cameBack = () => {
  if (!offline.value) return
  offline.value = false
  if (props.retry) emit('retry')
}
onMounted(() => {
  offline.value = navigator.onLine === false
  window.addEventListener('offline', wentOffline)
  window.addEventListener('online', cameBack)
})
onBeforeUnmount(() => {
  window.removeEventListener('offline', wentOffline)
  window.removeEventListener('online', cameBack)
})
</script>

<template>
  <div
    role="alert"
    class="flex min-h-row flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-(--app-border) bg-(--app-surface) px-4 py-3 max-md:px-3.5"
    data-load-failed
    :data-offline="offline || undefined"
  >
    <UIcon
      :name="offline ? 'i-lucide-wifi-off' : 'i-lucide-circle-alert'"
      class="size-4 shrink-0"
      :class="offline ? 'text-(--app-text-muted)' : 'text-(--app-danger)'"
      aria-hidden="true"
    />
    <!-- the row is the measure: «Riprova» at its end, not after 75 characters (the cap of main.css is unlayered) -->
    <p v-if="offline" class="max-w-none! min-w-0 flex-1">
      <span class="font-semibold">{{ $t('offline.title') }}</span>
      {{ $t('offline.text') }}
    </p>
    <p v-else class="max-w-none! min-w-0 flex-1">{{ text }}</p>
    <UButton v-if="retry" color="neutral" variant="outline" size="sm" @click="$emit('retry')">
      {{ $t('account.retry') }}
    </UButton>
  </div>
</template>
