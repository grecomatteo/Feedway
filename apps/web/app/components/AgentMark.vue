<script setup lang="ts">
/**
 * The agents' icon (spec agenti e MCP §6.4, plan 10 Task M6): a post an agent created or changed
 * shows it in the calendar, in the list and in its page. Only the icon is shown (Matteo, 30/11):
 * «con Claude» stays in its tooltip and for screen readers.
 */
defineProps<{ via: string }>()
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center text-(--app-text-muted)"
    :title="$t('agents.via', { name: via })"
    data-agent-mark
  >
    <UIcon name="i-lucide-bot" class="size-3.5 shrink-0" aria-hidden="true" />
    <span class="sr-only">{{ $t('agents.via', { name: via }) }}</span>
  </span>
</template>
