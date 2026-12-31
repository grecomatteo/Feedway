<script setup lang="ts">
/**
 * One problem on top of a page or of a section, said at once to a screen reader: the same row as
 * «Da sistemare», alone on its surface. `quiet` for what is there from the start (a post in
 * «Eliminati»), which is read in its place instead.
 */
withDefaults(
  defineProps<{
    title: string
    detail?: string | null
    tone?: 'warning' | 'danger'
    quiet?: boolean
  }>(),
  { detail: null, tone: 'danger', quiet: false },
)
</script>

<template>
  <div :role="quiet ? 'note' : 'alert'" data-page-problem>
    <ProblemList :label="title">
      <ProblemRow :title="title" :detail="detail" :tone="tone">
        <slot />
        <template v-if="$slots.below" #below><slot name="below" /></template>
      </ProblemRow>
    </ProblemList>
  </div>
</template>
