<script setup lang="ts">
import type { VNode } from 'vue'

// A legal page in the style of the redesign: the reading column, and beside it the sections of the
// page (on the phone, folded above the text). The sections come from the page's own <h2 id>, so a
// new heading shows up in the list without touching anything else.
const props = defineProps<{ title: string; updatedOn: string }>()
const slots = defineSlots<{ default(): VNode[] }>()
const { t, locale } = useI18n()

const updated = computed(() =>
  new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${props.updatedOn}T12:00:00Z`),
  ),
)

const sections = computed(() =>
  slots
    .default()
    .filter((node) => node.type === 'h2' && typeof node.props?.id === 'string')
    .filter((node) => typeof node.children === 'string')
    .map((node) => ({ id: node.props?.id as string, title: node.children as string })),
)
</script>

<template>
  <main id="contenuto" class="legal wrap">
    <header class="legal-head">
      <h1>{{ title }}</h1>
      <p class="muted">{{ t('common.updatedOn', { date: updated }) }}</p>
    </header>
    <template v-if="sections.length > 2">
      <nav class="legal-toc legal-toc-side" :aria-label="t('legal.contents')">
        <p class="legal-toc-title" aria-hidden="true">{{ t('legal.contents') }}</p>
        <a v-for="s in sections" :key="s.id" :href="`#${s.id}`">{{ s.title }}</a>
      </nav>
      <details class="legal-toc legal-toc-fold">
        <summary>{{ t('legal.contents') }} <SiteIcon name="chevron-down" /></summary>
        <nav :aria-label="t('legal.contents')">
          <a v-for="s in sections" :key="s.id" :href="`#${s.id}`">{{ s.title }}</a>
        </nav>
      </details>
    </template>
    <div class="prose">
      <slot />
    </div>
  </main>
</template>
