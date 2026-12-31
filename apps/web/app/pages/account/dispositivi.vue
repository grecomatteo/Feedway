<script setup lang="ts">
definePageMeta({ layout: 'personal' })

interface MySession {
  id: string
  device: { browser: string; os: string }
  ipApprox: string | null
  createdAt: string
  lastActiveAt: string
  current: boolean
}

const { t } = useI18n()

useHead({ title: () => t('devices.title') })

const { data, error, refresh } = useFetch<{ items: MySession[] }>('/api/v1/me/sessions', {
  key: 'my-sessions',
  server: false,
  lazy: true,
})
const signedOut = computed(() => error.value?.statusCode === 401)
// after "Esci da tutti" this device has no session either: the page says so, nothing else to load
const allSignedOut = ref(false)
</script>

<template>
  <SettingsShell>
    <p
      v-if="allSignedOut"
      role="status"
      class="flex items-center gap-2 text-detail text-(--app-text-muted)"
    >
      <UIcon name="i-lucide-circle-check" aria-hidden="true" />
      {{ $t('devices.allSignedOut') }}
    </p>
    <ListSkeleton v-else-if="!data && !error" :label="$t('account.loading')" />
    <LoadFailed
      v-else-if="error"
      :text="signedOut ? $t('account.signedOut') : $t('devices.loadError')"
      :retry="!signedOut"
      @retry="() => refresh()"
    />
    <DeviceList
      v-else-if="data"
      :sessions="data.items"
      @changed="() => refresh()"
      @all-signed-out="allSignedOut = true"
    />
  </SettingsShell>
</template>
