<script setup lang="ts">
definePageMeta({ layout: 'auth' })

const { t } = useI18n()

useHead({ title: () => t('accountDeletion.doneTitle') })
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-center">{{ $t('accountDeletion.doneTitle') }}</h1>
    <p role="status" class="text-center text-detail text-(--app-text-muted)">
      {{ $t('accountDeletion.done') }}
    </p>
    <UButton block to="/accedi" color="neutral" variant="outline">
      {{ $t('accountDeletion.signIn') }}
    </UButton>
  </div>
</template>
