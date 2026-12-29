<script setup lang="ts" generic="T extends string">
import { vScrollEdges } from '~/utils/scroll-edges'

/**
 * The filter above a list («Tutti 9 · Bozze 2 · Programmati 3», D-81): toggle buttons in a sunken
 * well, the chosen one on a white surface. On a phone each choice is 36 high, and in a `Toolbar`
 * the filter fills the line, and fades at the edge where more of it scrolls (D-102.8). Never wider
 * than its place: on a 320 px phone the choices scroll inside it, not the page (WCAG 1.4.10).
 */
withDefaults(
  defineProps<{
    label: string
    options: { value: T; label: string; count?: number; disabled?: boolean; icon?: string }[]
    /** Every choice as wide as the others, on the whole width (the editor's «Tipo»). */
    wide?: boolean
  }>(),
  { wide: false },
)
const model = defineModel<T>({ required: true })
</script>

<template>
  <div
    v-scroll-edges
    role="group"
    :aria-label="label"
    class="max-w-full gap-0.5 overflow-x-auto rounded-control border border-(--app-border) bg-(--app-surface-sunken) p-[3px] [scrollbar-width:none]"
    :class="wide ? 'flex' : 'inline-flex'"
    data-segmented
  >
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      :aria-pressed="model === o.value"
      :disabled="o.disabled"
      class="inline-flex h-7 items-center justify-center gap-1.5 rounded-[5px] px-2.5 whitespace-nowrap transition-colors disabled:opacity-55 max-md:h-9"
      :class="[
        // four choices on the whole of a 390 px phone (the plan's «Tipo»): less room around each
        wide ? 'flex-1 max-md:gap-1 max-md:px-1.5' : '',
        model === o.value
          ? 'bg-(--app-surface) font-semibold text-(--app-text) shadow-[var(--app-shadow-1),0_0_0_1px_var(--app-border)]'
          : 'font-medium text-(--app-text-muted) enabled:hover:text-(--app-text)',
      ]"
      @click="model = o.value"
    >
      <UIcon v-if="o.icon" :name="o.icon" class="size-4 shrink-0" aria-hidden="true" />
      <slot name="option" :option="o">{{ o.label }}</slot>
      <span v-if="o.count !== undefined" class="font-normal text-(--app-text-muted) tabular-nums">{{
        o.count
      }}</span>
    </button>
  </div>
</template>
