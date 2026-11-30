<script setup lang="ts">
import { SITE } from '~/legal'

// The 404 page (spec §14.5): links to the home page and to «Accedi» when it exists. Also the body
// of any other error, with its own words.
const props = withDefaults(defineProps<{ statusCode?: number }>(), { statusCode: 404 })
const { t } = useI18n()
const localePath = useLocalePath()
const notFound = computed(() => props.statusCode === 404)

useSeoMeta({ title: () => t('notFound.meta'), robots: 'noindex' })
</script>

<template>
  <main id="contenuto" class="not-found wrap">
    <p class="not-found-code" aria-hidden="true">{{ statusCode }}</p>
    <h1>{{ notFound ? t('notFound.title') : t('notFound.errorTitle') }}</h1>
    <p class="lead muted">{{ notFound ? t('notFound.text') : t('notFound.errorText') }}</p>
    <div class="not-found-actions">
      <NuxtLink :to="localePath('/')" class="btn btn-outline">{{ t('notFound.home') }}</NuxtLink>
      <a v-if="SITE.signInUrl" :href="SITE.signInUrl" class="btn btn-outline">{{
        t('common.signIn')
      }}</a>
    </div>
  </main>
</template>
