<script setup lang="ts">
import { LEGAL, PLACEHOLDER } from '~/legal'

const { t } = useI18n()
const localePath = useLocalePath()
const SECTIONS = ['prodotto', 'pubblicazione', 'cliente', 'domande'] as const
const LEGAL_PAGES = [
  ['/privacy', 'footer.privacy'],
  ['/cancellazione-dati', 'footer.deletion'],
  ['/termini', 'footer.terms'],
] as const
</script>

<template>
  <footer class="site-footer">
    <div class="wrap foot-row">
      <img src="/brand/feedway-horizontal-bianco.svg" alt="Feedway" width="124" height="36" />
      <nav :aria-label="t('footer.homeSections')">
        <NuxtLink v-for="id in SECTIONS" :key="id" :to="`${localePath('/')}#${id}`">{{
          t(`header.anchors.${id}`)
        }}</NuxtLink>
      </nav>
      <nav :aria-label="t('footer.legal')">
        <NuxtLink v-for="[path, label] in LEGAL_PAGES" :key="path" :to="localePath(path)">{{
          t(label)
        }}</NuxtLink>
      </nav>
    </div>
    <p class="wrap foot-note">
      © {{ new Date().getFullYear() }}
      {{ LEGAL.controllerName === PLACEHOLDER ? 'Feedway' : LEGAL.controllerName
      }}<template v-if="LEGAL.controllerDetails"> · {{ LEGAL.controllerDetails }}</template> ·
      {{ t('common.noCookies') }}
    </p>
    <div class="wordmark" aria-hidden="true">
      <img src="/brand/feedway-wordmark-arancio.svg" alt="" width="444" height="128" />
    </div>
  </footer>
</template>
