<script setup lang="ts">
import type { PrivacyNotice } from '@app/contracts'

definePageMeta({ layout: 'auth', authWide: true })

const { t } = useI18n()
useHead({ title: () => t('privacyNotice.title') })

const { data, status, error, refresh } = useFetch<PrivacyNotice>('/api/v1/privacy', {
  key: 'privacy-notice',
  server: false,
  lazy: true,
})
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-center">{{ $t('privacyNotice.title') }}</h1>
    <ListSkeleton v-if="status === 'pending' || status === 'idle'" :label="$t('account.loading')" />
    <div v-else-if="error" role="alert" class="space-y-3">
      <p class="text-detail text-(--app-danger)">{{ $t('account.loadError') }}</p>
      <UButton color="neutral" variant="outline" @click="() => refresh()">
        {{ $t('account.retry') }}
      </UButton>
    </div>
    <PrivacyNoticeView v-else-if="data" :notice="data" />
    <UButton to="/accedi" color="neutral" variant="outline">
      {{ $t('privacyNotice.backToSignIn') }}
    </UButton>
  </div>
</template>
