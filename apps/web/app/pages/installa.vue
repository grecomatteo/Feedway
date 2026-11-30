<script setup lang="ts">
/**
 * How to put Feedway on the Home screen (plan 10, Task 8): the iPhone has no install prompt, so
 * its menu opens this page; Android's steps are here too, for a browser that did not offer it.
 * Open to anyone: the guide of a test links it before signing in.
 */
definePageMeta({ layout: 'auth' })

const { t, tm, rt } = useI18n()
useHead({ title: () => t('app.install.title') })

const groups = computed(() => [
  {
    title: t('app.install.iphoneTitle'),
    steps: (tm('app.install.iphoneSteps') as string[]).map((s) => rt(s)),
  },
  {
    title: t('app.install.androidTitle'),
    steps: (tm('app.install.androidSteps') as string[]).map((s) => rt(s)),
  },
])
</script>

<template>
  <div class="space-y-6">
    <div class="space-y-2 text-center">
      <h1>{{ $t('app.install.title') }}</h1>
      <p class="text-(--app-text-muted)">{{ $t('app.install.intro') }}</p>
    </div>
    <section v-for="group in groups" :key="group.title" class="space-y-2">
      <h2 class="font-semibold">{{ group.title }}</h2>
      <ol class="list-decimal space-y-1.5 ps-5 marker:text-(--app-text-muted)">
        <li v-for="step in group.steps" :key="step">{{ step }}</li>
      </ol>
    </section>
    <p class="text-detail text-(--app-text-muted)">{{ $t('app.install.iphoneNoShare') }}</p>
    <UButton to="/" block class="min-h-control" color="neutral" variant="outline">
      {{ $t('app.install.back') }}
    </UButton>
  </div>
</template>
