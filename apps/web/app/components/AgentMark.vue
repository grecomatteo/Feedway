<script setup lang="ts">
/**
 * «con Claude» (spec agenti e MCP §6.4, plan 10 Task M6): a post an agent created or changed says
 * so in the calendar, in the list and in its page, so whoever looks sees it came from a chat.
 * `compact` shows only the icon, where the card has no room: the card's name says it in words.
 */
defineProps<{ via: string; compact?: boolean }>()
</script>

<template>
  <span
    class="inline-flex min-w-0 shrink-0 items-center gap-1 text-caption text-(--app-text-muted)"
    :title="$t('agents.via', { name: via })"
    data-agent-mark
  >
    <UIcon name="i-lucide-bot" class="size-3.5 shrink-0" aria-hidden="true" />
    <span v-if="!compact" class="truncate">{{ $t('agents.via', { name: via }) }}</span>
  </span>
</template>
