<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

/**
 * «⋯» at the end of a row: every action that does not solve a problem lives here. The trigger
 * names the row («Azioni per Forno Luce»); the menu opens and moves with the keyboard. One size
 * everywhere: 30 with a mouse, 44 under a finger.
 */
defineProps<{
  name: string
  items: DropdownMenuItem[] | DropdownMenuItem[][]
  /** the trigger's name when «Azioni per <name>» would repeat another trigger on the page */
  label?: string
}>()
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end' }">
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      icon="i-lucide-ellipsis"
      class="pointer-coarse:size-11"
      :aria-label="label ?? $t('lists.actionsFor', { name })"
    />
  </UDropdownMenu>
</template>
