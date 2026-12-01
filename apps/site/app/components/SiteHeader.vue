<script setup lang="ts">
import { SITE } from '~/legal'

const { t } = useI18n()
const localePath = useLocalePath()

// one orange button per page: on the form page the form's own button is the one
const route = useRoute()
const onHome = computed(() => route.path === localePath('/'))
const onDemo = computed(() => route.path.startsWith(localePath('/richiedi-una-demo')))

const ANCHORS = ['prodotto', 'pubblicazione', 'cliente', 'chat', 'domande'] as const

const scrolled = ref(false)
const current = ref('')
let observer: IntersectionObserver | undefined

function onScroll() {
  scrolled.value = window.scrollY > 8
}

function watchSections() {
  observer?.disconnect()
  current.value = ''
  if (!onHome.value) return
  // a section is current while it crosses the middle of the screen
  observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) current.value = e.target.id
        else if (current.value === e.target.id) current.value = ''
      }
    },
    { rootMargin: '-50% 0px -50% 0px' },
  )
  for (const id of ANCHORS) {
    const el = document.getElementById(id)
    if (el) observer.observe(el)
  }
}

onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
  watchSections()
})
watch(onHome, () => nextTick(watchSections))
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
  observer?.disconnect()
})
</script>

<template>
  <header class="site-header" :class="{ scrolled, 'on-home': onHome }">
    <div class="wrap bar">
      <NuxtLink :to="localePath('/')" class="logo" :aria-label="t('common.homeLink')">
        <BrandLogo />
      </NuxtLink>
      <nav v-if="onHome" :aria-label="t('header.sections')" class="anchors">
        <a
          v-for="id in ANCHORS"
          :key="id"
          :href="`#${id}`"
          :aria-current="current === id ? 'true' : undefined"
          >{{ t(`header.anchors.${id}`) }}</a
        >
      </nav>
      <div class="actions">
        <a v-if="SITE.signInUrl" :href="SITE.signInUrl" class="btn btn-outline">{{
          t('common.signIn')
        }}</a>
        <NuxtLink v-if="!onDemo" :to="localePath('/richiedi-una-demo')" class="btn btn-primary">{{
          t('common.requestDemo')
        }}</NuxtLink>
      </div>
    </div>
  </header>
</template>
