<script setup lang="ts">
import type { AgentRow } from '~/components/AgentConnectionList.vue'

definePageMeta({ layout: 'personal' })

interface MyAgent {
  id: string
  clientName: string
  clientHost: string
  scopes: string[]
  organization: { id: string; name: string; slug: string }
  createdAt: string
  lastUsedAt: string | null
}

const { t } = useI18n()
const panelOrigin = useRequestURL().origin

useHead({ title: () => t('account.tabs.agents') })

const { data, error, refresh } = useFetch<{ mcpUrl: string | null; items: MyAgent[] }>(
  '/api/v1/me/agents',
  { key: 'my-agents', server: false, lazy: true },
)
const rows = computed<AgentRow[]>(() =>
  (data.value?.items ?? []).map((a) => ({
    id: a.id,
    clientName: a.clientName,
    clientHost: a.clientHost,
    scopes: a.scopes,
    createdAt: a.createdAt,
    lastUsedAt: a.lastUsedAt,
    in: a.organization.name,
    revokePath: `/api/v1/me/agents/${encodeURIComponent(a.id)}`,
  })),
)
</script>

<template>
  <SettingsShell>
    <p v-if="!data && !error" role="status">{{ $t('account.loading') }}</p>
    <div v-else-if="error" role="alert" class="space-y-3">
      <p class="flex items-center gap-2 text-(--app-danger)">
        <UIcon name="i-lucide-triangle-alert" aria-hidden="true" />
        {{ $t('agents.list.loadError') }}
      </p>
      <UButton color="neutral" variant="outline" @click="() => refresh()">
        {{ $t('account.retry') }}
      </UButton>
    </div>
    <template v-else-if="data">
      <!-- the list first, then the guide, closed (review 1/12, n. 8) -->
      <AgentConnectionList
        :title="$t('agents.list.mine')"
        :items="rows"
        :empty="$t('agents.list.emptyMine')"
        @changed="() => refresh()"
      />
      <AgentGuide :mcp-url="data.mcpUrl" />
      <ApiTokens :mcp-url="data.mcpUrl" :api-url="panelOrigin" />
    </template>
  </SettingsShell>
</template>
