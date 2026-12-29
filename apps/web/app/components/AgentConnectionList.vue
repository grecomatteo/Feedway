<script setup lang="ts">
/**
 * The agents connected (plan 10 Task M2): one row each, with what it may do, whose it is or in
 * which agency, when it was last used, and «Scollega» in the row's menu after a confirmation.
 * The same list in the agency's settings (`by` names the person) and in the account (`in` names
 * the agency).
 */
export interface AgentRow {
  id: string
  clientName: string
  clientHost: string
  scopes: string[]
  createdAt: string
  lastUsedAt: string | null
  /** the person, in the agency's list when the reader sees everyone's */
  by?: string
  /** the agency, in the account's list */
  in?: string
  /** where «Scollega» sends the DELETE */
  revokePath: string
}

const props = defineProps<{
  title: string
  items: AgentRow[]
  empty: string
  emptyText?: string
}>()
const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const { call, failure } = useApi()
const done = useFlash()
const problem = ref<string | null>(null)
const sending = ref(false)
const asked = ref<AgentRow | null>(null)
const confirmOpen = computed({
  get: () => asked.value !== null,
  set: (value) => {
    if (!value) asked.value = null
  },
})

const SCOPE_ORDER = ['read', 'drafts', 'schedule', 'publish'] as const
const scopesOf = (row: AgentRow) =>
  SCOPE_ORDER.filter((s) => row.scopes.includes(s)).map((s) => t(`agents.scopes.${s}.label`))
const detailOf = (row: AgentRow) =>
  [
    row.by ? t('agents.list.by', { name: row.by }) : null,
    row.in ? t('agents.list.in', { agency: row.in }) : null,
    row.lastUsedAt
      ? t('agents.list.lastUsed', { date: formatRelative(row.lastUsedAt) })
      : t('agents.list.neverUsed'),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')

async function revoke() {
  const row = asked.value
  if (!row) return
  sending.value = true
  problem.value = null
  done.value = null
  try {
    await call('DELETE', row.revokePath)
    done.value = t('agents.list.revoked', { client: row.clientName })
    asked.value = null
    emit('changed')
  } catch (e) {
    problem.value = failure(e).message
    asked.value = null
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <SettingsGroup :title="props.title" :bare="props.items.length === 0">
    <template #aside>
      <p v-if="done" role="status" class="text-detail text-(--app-text-muted)">{{ done }}</p>
    </template>
    <EmptyState
      v-if="props.items.length === 0"
      :title="props.empty"
      :text="props.emptyText"
      icon="i-lucide-bot"
    />
    <ul v-else :aria-label="props.title" data-agent-list>
      <li
        v-for="row in props.items"
        :key="row.id"
        class="flex min-h-15 items-center gap-3 border-t border-(--app-border) px-4 py-3 first:border-t-0"
        data-agent-row
      >
        <UIcon
          name="i-lucide-bot"
          class="size-5 shrink-0 text-(--app-text-muted)"
          aria-hidden="true"
        />
        <div class="grid min-w-0 flex-1 gap-0.5">
          <p class="flex flex-wrap items-baseline gap-x-2 font-semibold">
            <span class="min-w-0 truncate">{{ row.clientName }}</span>
            <span class="text-detail font-normal text-(--app-text-muted)">{{
              row.clientHost
            }}</span>
          </p>
          <p class="text-detail text-(--app-text-muted)">{{ scopesOf(row).join(' · ') }}</p>
          <p class="text-detail text-(--app-text-muted)">{{ detailOf(row) }}</p>
        </div>
        <RowActions
          :name="row.clientName"
          :items="[
            {
              label: $t('agents.list.revoke'),
              icon: 'i-lucide-unplug',
              color: 'error',
              onSelect: () => {
                asked = row
              },
            },
          ]"
        />
      </li>
    </ul>
  </SettingsGroup>
  <p v-if="problem" role="alert" class="text-detail text-(--app-danger)">{{ problem }}</p>

  <UModal
    v-model:open="confirmOpen"
    :title="$t('agents.list.confirmTitle', { client: asked?.clientName ?? '' })"
    :description="$t('agents.list.confirmText')"
  >
    <template #footer>
      <UButton color="neutral" variant="ghost" @click="confirmOpen = false">
        {{ $t('security.cancel') }}
      </UButton>
      <UButton color="error" :loading="sending" @click="revoke">
        {{ $t('agents.list.revoke') }}
      </UButton>
    </template>
  </UModal>
</template>
