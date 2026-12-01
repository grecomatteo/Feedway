<script setup lang="ts">
import type { AgentRow } from '~/components/AgentConnectionList.vue'

definePageMeta({ layout: 'agency' })

type Scope = 'read' | 'drafts' | 'schedule' | 'publish'
interface Rules {
  enabled: boolean
  maxScope: Scope
  dailyPostLimit: number
}
interface AgencyAgent {
  id: string
  clientName: string
  clientHost: string
  scopes: Scope[]
  person: { id: string; displayName: string }
  mine: boolean
  createdAt: string
  lastUsedAt: string | null
}
interface Page {
  mcpUrl: string | null
  settings: Rules | null
  canManageSettings: boolean
  seesEveryone: boolean
  items: AgencyAgent[]
}

const org = useOrganization()
const { t } = useI18n()
const { call, failure } = useApi()
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()

useHead({ title: () => t('orgSettings.tabs.agents') })
if (!org.may.value.viewSettings) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

const { data, error, refresh } = useFetch<Page>(() => org.api('/agents'), {
  key: () => `agents-${org.slug.value}`,
  server: false,
  lazy: true,
})

const rows = computed<AgentRow[]>(() =>
  (data.value?.items ?? []).map((a) => ({
    id: a.id,
    clientName: a.clientName,
    clientHost: a.clientHost,
    scopes: a.scopes,
    createdAt: a.createdAt,
    lastUsedAt: a.lastUsedAt,
    ...(data.value?.seesEveryone ? { by: a.person.displayName } : {}),
    revokePath: org.api(`/agents/${encodeURIComponent(a.id)}`),
  })),
)

// ---- the agency's rules: the Owner changes them, the Admin reads them
const form = reactive<Rules>({ enabled: true, maxScope: 'schedule', dailyPostLimit: 100 })
watch(
  () => data.value?.settings,
  (rules) => {
    if (rules) Object.assign(form, rules)
  },
  { immediate: true },
)
const editable = computed(() => data.value?.canManageSettings === true)
const SCOPES: Scope[] = ['read', 'drafts', 'schedule', 'publish']
const scopeItems = computed(() =>
  SCOPES.map((s) => ({ value: s, label: t(`agents.scopes.${s}.label`) })),
)
const state = reactive({ sending: false, problem: null as string | null, field: '', done: false })
async function save() {
  Object.assign(state, { sending: true, problem: null, field: '', done: false })
  try {
    await withReauth(async () => {
      const saved = await call<Rules>('PATCH', org.api('/agents/settings'), { ...form })
      if (data.value) data.value = { ...data.value, settings: saved }
    })
    state.done = true
    // turning them off or lowering the most they may do ends some connections
    await refresh()
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) {
      const f = failure(e)
      state.problem = f.message
      state.field = f.field ?? ''
    }
  } finally {
    state.sending = false
  }
}
const passkeys = computed(() => org.me.value?.secondFactor.passkeys ?? 0)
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
      <AgentConnectionList
        :title="data.seesEveryone ? $t('agents.list.everyone') : $t('agents.list.mine')"
        :items="rows"
        :empty="$t('agents.list.empty')"
        @changed="() => refresh()"
      />

      <form v-if="data.settings" class="grid gap-4" novalidate @submit.prevent="save">
        <SettingsGroup :title="$t('agents.rules.title')">
          <template v-if="!editable" #aside>
            <p class="text-detail text-(--app-text-muted)">{{ $t('agents.rules.ownerOnly') }}</p>
          </template>
          <SettingsRow
            :label="$t('agents.rules.enabled')"
            :hint="
              form.enabled ? $t('agents.rules.enabledHintOn') : $t('agents.rules.enabledHintOff')
            "
            inline
          >
            <USwitch
              v-model="form.enabled"
              size="lg"
              :disabled="!editable"
              :aria-label="$t('agents.rules.enabled')"
            />
          </SettingsRow>
          <SettingsRow :label="$t('agents.rules.maxScope')" :hint="$t('agents.rules.maxScopeHint')">
            <UFormField
              name="maxScope"
              :error="state.field === 'maxScope' ? (state.problem ?? undefined) : undefined"
            >
              <URadioGroup
                v-model="form.maxScope"
                :items="scopeItems"
                :disabled="!editable || !form.enabled"
                :aria-label="$t('agents.rules.maxScope')"
                :ui="{ item: 'min-h-11 items-center' }"
              />
            </UFormField>
          </SettingsRow>
          <SettingsRow
            :label="$t('agents.rules.dailyPostLimit')"
            :hint="$t('agents.rules.dailyPostLimitHint')"
            for="agents-daily"
          >
            <UFormField
              name="dailyPostLimit"
              class="w-full max-w-[160px]"
              :error="state.field === 'dailyPostLimit' ? (state.problem ?? undefined) : undefined"
            >
              <UInput
                id="agents-daily"
                v-model.number="form.dailyPostLimit"
                type="number"
                inputmode="numeric"
                min="1"
                max="1000"
                class="w-full"
                :disabled="!editable || !form.enabled"
                :ui="{ base: 'bg-(--app-surface)' }"
              />
            </UFormField>
          </SettingsRow>
        </SettingsGroup>
        <p
          v-if="state.problem && !['maxScope', 'dailyPostLimit'].includes(state.field)"
          role="alert"
          class="text-(--app-danger)"
        >
          {{ state.problem }}
        </p>
        <div v-if="editable" class="flex flex-wrap items-center gap-3">
          <UButton type="submit" color="neutral" variant="outline" :loading="state.sending">
            {{ $t('agents.rules.save') }}
          </UButton>
          <p v-if="state.done" role="status" class="text-(--app-success)">
            {{ $t('agents.rules.saved') }}
          </p>
        </div>
      </form>
      <!-- the list and the rules first, then the guide, closed (review 1/12, n. 7) -->
      <AgentGuide :mcp-url="data.mcpUrl" />
    </template>
    <ReauthDialog v-model:open="reauthOpen" :passkeys="passkeys" @done="reauthDone" />
  </SettingsShell>
</template>
