<script setup lang="ts">
// Reached without JavaScript: the function redirects here when a request is invalid or cannot be
// sent. A static page cannot read the query string, so each reason has its own address.
definePageMeta({ alias: '/richiedi-una-demo/da-correggere' })

const { t } = useI18n()
const localePath = useLocalePath()
const route = useRoute()
const invalid = computed(() => route.path.includes('da-correggere'))
useSeoMeta({ title: () => t('demo.notSent.meta'), robots: 'noindex' })
</script>

<template>
  <main id="contenuto" class="demo wrap">
    <section class="demo-card sent" aria-labelledby="non-inviata-titolo">
      <h1 id="non-inviata-titolo">{{ t('demo.notSent.title') }}</h1>
      <p role="alert" class="form-alert">
        <SiteIcon name="circle-alert" />{{ invalid ? t('demo.notSent.invalid') : t('demo.failed') }}
      </p>
      <NuxtLink :to="localePath('/richiedi-una-demo')" class="btn btn-primary">{{
        t('demo.notSent.back')
      }}</NuxtLink>
    </section>
  </main>
</template>
