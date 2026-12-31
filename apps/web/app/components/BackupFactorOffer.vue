<script setup lang="ts">
/**
 * Shown when a passkey just became the only second factor of a role that requires one: losing
 * the device would lock the person out, since a password reset still asks for the factor.
 */
withDefaults(defineProps<{ heading?: 'h1' | 'h2' }>(), { heading: 'h2' })
const emit = defineEmits<{ later: [] }>()
const session = useSession()
const going = ref(false)

async function addNow() {
  going.value = true
  try {
    // the passkey sign-in replaced the session: the page guard must see it as active
    await session.load({ themeWithNextPage: true })
    await navigateTo('/account/sicurezza')
  } finally {
    going.value = false
  }
}
</script>

<template>
  <section aria-labelledby="backup-factor" class="space-y-4">
    <!-- the page's own heading where nothing above names it (the activation's last steps) -->
    <component
      :is="heading"
      id="backup-factor"
      :class="heading === 'h1' ? 'text-center' : 'text-xl'"
      >{{ $t('backupFactor.title') }}</component
    >
    <p class="text-center text-detail text-(--app-text-muted)">{{ $t('backupFactor.explain') }}</p>
    <div class="flex flex-col gap-3">
      <UButton block :loading="going" @click="addNow">
        {{ $t('backupFactor.addNow') }}
      </UButton>
      <UButton block color="neutral" variant="ghost" :disabled="going" @click="emit('later')">
        {{ $t('backupFactor.later') }}
      </UButton>
    </div>
  </section>
</template>
