<script setup lang="ts">
/**
 * «Collega una chat» (plan 10 Task M2): the address of the MCP server with «Copia», and in two
 * lines where each chat takes it. The full guide, with pictures, comes with task F11. Without a
 * public address there is nothing to paste: the group says what is missing instead.
 */
const props = defineProps<{ mcpUrl: string | null }>()
const { t } = useI18n()
const command = computed(() =>
  props.mcpUrl ? `claude mcp add --transport http feedway ${props.mcpUrl}` : '',
)
</script>

<template>
  <SettingsGroup :title="$t('agents.guide.title')">
    <template v-if="!mcpUrl" #aside>
      <StatusDot tone="warning" :label="$t('agents.guide.missing')" />
    </template>
    <div v-if="mcpUrl" class="grid gap-4 px-4 py-4" data-agent-guide>
      <p class="text-(--app-text-muted)">{{ $t('agents.guide.text') }}</p>
      <CopyLinkField
        :url="mcpUrl"
        :label="$t('agents.guide.url')"
        :copied="t('agents.guide.copied')"
      />
      <ul class="grid gap-3">
        <li class="flex gap-3">
          <UIcon
            name="i-lucide-message-circle"
            class="mt-0.5 size-4 shrink-0 text-(--app-text-muted)"
            aria-hidden="true"
          />
          <span>{{ $t('agents.guide.claude') }}</span>
        </li>
        <li class="flex gap-3">
          <UIcon
            name="i-lucide-terminal"
            class="mt-0.5 size-4 shrink-0 text-(--app-text-muted)"
            aria-hidden="true"
          />
          <div class="grid min-w-0 flex-1 gap-2">
            <span>{{ $t('agents.guide.claudeCode') }}</span>
            <code
              class="block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all"
              >{{ command }}</code
            >
          </div>
        </li>
        <li class="flex gap-3">
          <UIcon
            name="i-lucide-messages-square"
            class="mt-0.5 size-4 shrink-0 text-(--app-text-muted)"
            aria-hidden="true"
          />
          <span>{{ $t('agents.guide.chatgpt') }}</span>
        </li>
      </ul>
    </div>
    <p v-else class="px-4 py-3 text-(--app-text-muted)">{{ $t('agents.guide.missingText') }}</p>
  </SettingsGroup>
</template>
