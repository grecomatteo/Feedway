<script setup lang="ts">
import type { NuxtError } from '#app'

// Replaces app.vue when a page fails or does not exist in the browser, so it brings the header
// and the footer itself.
defineProps<{ error: NuxtError }>()
const { t } = useI18n()
</script>

<template>
  <a class="skip" href="#contenuto">{{ t('common.skip') }}</a>
  <SiteHeader />
  <NotFound :status-code="error.statusCode" />
  <SiteFooter />
</template>
