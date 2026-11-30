<script setup lang="ts">
const { t } = useI18n()
const localePath = useLocalePath()
useSeoMeta({ title: () => t('demo.sent.meta'), robots: 'noindex' })
</script>

<template>
  <main id="contenuto" class="demo wrap">
    <section class="demo-card sent" aria-labelledby="inviata-titolo">
      <SiteIcon name="circle-check" class="sent-mark" />
      <h1 id="inviata-titolo">{{ t('demo.sent.title') }}</h1>
      <p class="muted">{{ t('demo.sent.text') }}</p>
      <NuxtLink :to="localePath('/')" class="btn btn-outline">{{ t('demo.sent.back') }}</NuxtLink>
    </section>
  </main>
</template>
