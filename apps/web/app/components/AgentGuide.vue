<script setup lang="ts">
/**
 * «Collega una chat» (plan 10 Tasks M2 and M10): the address of the MCP server with «Copia», then
 * then, closed under «Come si collega, passo per passo» (review 1/12), the steps of the chosen
 * chat (Claude, Claude Code, ChatGPT, a script with a personal token), what the first access
 * asks, how to remove a connection and what to do when it does not work.
 * The same guide, longer, is docs/guide/collega-feedway-a-claude-e-chatgpt.md. Without a public
 * address there is nothing to paste: the group says what is missing instead.
 */
const props = defineProps<{ mcpUrl: string | null }>()
const { t } = useI18n()

type Chat = 'claude' | 'claudeCode' | 'chatgpt' | 'script'
const chat = ref<Chat>('claude')
const chats = computed(() =>
  (['claude', 'claudeCode', 'chatgpt', 'script'] as const).map((value) => ({
    value,
    label: t(`agents.guide.chats.${value}`),
  })),
)

const url = computed(() => props.mcpUrl ?? '')
/** The commands to copy, with the address in them; a token is never written here. */
const commands = computed(() => ({
  plugin: [
    'claude plugin marketplace add grecomatteo/feedway',
    `claude plugin install feedway@feedway --config mcp_url=${url.value}`,
  ].join('\n'),
  server: `claude mcp add --transport http --scope user feedway ${url.value}`,
  token: `claude mcp add --transport http --scope user feedway ${url.value} --header "Authorization: Bearer $FEEDWAY_TOKEN"`,
}))
const steps = computed(() => {
  const count = { claude: 4, claudeCode: 3, chatgpt: 4, script: 3 }[chat.value]
  return Array.from({ length: count }, (_, i) => t(`agents.guide.steps.${chat.value}.${i + 1}`))
})
const apiUrl = computed(() =>
  import.meta.client ? `${window.location.origin}/api/v1/openapi.json` : '/api/v1/openapi.json',
)
</script>

<template>
  <SettingsGroup :title="$t('agents.guide.title')">
    <template v-if="!mcpUrl" #aside>
      <StatusDot tone="warning" :label="$t('agents.guide.missing')" />
    </template>
    <div v-if="mcpUrl" class="grid gap-5 px-4 py-4" data-agent-guide>
      <p class="text-detail text-(--app-text-muted)">{{ $t('agents.guide.text') }}</p>
      <CopyLinkField
        :url="mcpUrl"
        :label="$t('agents.guide.url')"
        :copied="t('agents.guide.copied')"
      />

      <!-- the steps are read once: closed under what they serve (review 1/12, n. 7) -->
      <details class="group/steps" data-agent-steps>
        <summary
          class="-mx-1 flex min-h-control w-fit cursor-pointer list-none items-center gap-1.5 rounded-control px-1 font-medium text-(--app-text-muted) outline-none hover:text-(--app-text) focus-visible:ring-2 focus-visible:ring-(--app-focus) [&::-webkit-details-marker]:hidden"
        >
          <UIcon
            name="i-lucide-chevron-right"
            class="size-4 transition-transform duration-150 group-open/steps:rotate-90 motion-reduce:transition-none"
            aria-hidden="true"
          />
          {{ $t('agents.guide.howTo') }}
        </summary>
        <div class="mt-3 grid gap-3">
          <SegmentedFilter
            v-model="chat"
            :label="$t('agents.guide.chatsLabel')"
            :options="chats"
            class="max-w-full overflow-x-auto"
          />
          <ol class="grid list-decimal gap-2 pl-5" :aria-label="$t(`agents.guide.chats.${chat}`)">
            <li v-for="(step, i) in steps" :key="`${chat}-${i}`" class="pl-1">
              <span>{{ step }}</span>
              <code
                v-if="chat === 'claudeCode' && i === 0"
                class="mt-2 block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all whitespace-pre-wrap"
                data-command="plugin"
                >{{ commands.plugin }}</code
              >
              <code
                v-else-if="chat === 'claudeCode' && i === 1"
                class="mt-2 block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all"
                data-command="server"
                >{{ commands.server }}</code
              >
              <code
                v-else-if="chat === 'script' && i === 1"
                class="mt-2 block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all"
                data-command="token"
                >{{ commands.token }}</code
              >
              <code
                v-else-if="chat === 'script' && i === 2"
                class="mt-2 block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all"
                >{{ apiUrl }}</code
              >
            </li>
          </ol>
          <p v-if="chat === 'chatgpt'" class="text-detail text-(--app-text-muted)">
            {{ $t('agents.guide.chatgptPlans') }}
          </p>
          <p v-if="chat === 'script'" class="text-detail text-(--app-text-muted)">
            {{ $t('agents.guide.tokenSafe') }}
          </p>
        </div>

        <div class="mt-5 grid gap-4 border-t border-(--app-border) pt-4 md:grid-cols-3">
          <div class="grid content-start gap-1">
            <h3 class="font-semibold">{{ $t('agents.guide.first.title') }}</h3>
            <p class="text-detail text-(--app-text-muted)">{{ $t('agents.guide.first.text') }}</p>
          </div>
          <div class="grid content-start gap-1">
            <h3 class="font-semibold">{{ $t('agents.guide.remove.title') }}</h3>
            <p class="text-detail text-(--app-text-muted)">{{ $t('agents.guide.remove.text') }}</p>
          </div>
          <div class="grid content-start gap-1">
            <h3 class="font-semibold">{{ $t('agents.guide.trouble.title') }}</h3>
            <ul class="grid list-disc gap-1 pl-5 text-(--app-text-muted)">
              <li v-for="n in 5" :key="n">{{ $t(`agents.guide.trouble.${n}`) }}</li>
            </ul>
          </div>
        </div>
      </details>
    </div>
    <p v-else class="px-4 py-3 text-detail text-(--app-text-muted)">
      {{ $t('agents.guide.missingText') }}
    </p>
  </SettingsGroup>
</template>
