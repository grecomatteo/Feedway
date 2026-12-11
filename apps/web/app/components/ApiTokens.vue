<script setup lang="ts">
/**
 * «Token personali» (plan 10 Task M9, spec agenti e MCP §8.3): tokens for scripts and
 * automations (n8n, Make, `claude -p`), one agency each, with the permissions chosen. Made in a
 * side panel (a sheet on a phone) after the identity is confirmed; the token is shown once,
 * right after, and never again. «Revoca» in the row's menu, after a confirmation.
 */
interface TokenAgency {
  id: string
  name: string
  slug: string
  agentsEnabled: boolean
  maxScope: Scope
}
interface ApiToken {
  id: string
  name: string
  scopes: Scope[]
  organization: { id: string; name: string; slug: string }
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
}
type Scope = (typeof SCOPES)[number]

const props = defineProps<{ mcpUrl: string | null; apiUrl: string }>()

const SCOPES = ['read', 'drafts', 'schedule', 'publish'] as const
const EXPIRIES = ['7', '30', '90', '365', 'never'] as const

const { t } = useI18n()
const { call, failure } = useApi()
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()
const org = useOrganization()
const tabAgency = useState<string>('agency-slug', () => '')
const { data: factors } = useFetch<{ passkeys: unknown[] }>('/api/v1/me/second-factor', {
  key: 'second-factor',
  server: false,
  lazy: true,
})

const { data, error, refresh } = useFetch<{ items: ApiToken[]; agencies: TokenAgency[] }>(
  '/api/v1/me/api-tokens',
  { key: 'my-api-tokens', server: false, lazy: true },
)
const usable = computed(() => (data.value?.agencies ?? []).filter((a) => a.agentsEnabled))

// ---- the panel: a new token, then the token once
const open = ref(false)
const mode = ref<'form' | 'created'>('form')
const form = ref({
  name: '',
  organizationId: '',
  scopes: ['read', 'drafts'] as Scope[],
  expiry: '90' as (typeof EXPIRIES)[number],
})
const problem = ref<{ field: string | null; message: string } | null>(null)
const saving = ref(false)
const created = ref<{ token: string; item: ApiToken } | null>(null)

const agency = computed(() => usable.value.find((a) => a.id === form.value.organizationId))
const allowed = (scope: Scope) =>
  agency.value !== undefined && SCOPES.indexOf(scope) <= SCOPES.indexOf(agency.value.maxScope)

function start() {
  form.value = {
    name: '',
    organizationId:
      preferredAgency(usable.value, [tabAgency.value, deviceAgency(), org.slug.value])?.id ?? '',
    scopes: ['read', 'drafts'],
    expiry: '90',
  }
  problem.value = null
  created.value = null
  mode.value = 'form'
  open.value = true
}

function toggle(scope: Scope, on: boolean) {
  const next = new Set(form.value.scopes)
  if (on) next.add(scope)
  else next.delete(scope)
  form.value.scopes = SCOPES.filter((s) => next.has(s))
}

// an agency with a lower ceiling keeps only what it allows
watch(
  () => form.value.organizationId,
  () => {
    form.value.scopes = form.value.scopes.filter((s) => allowed(s))
  },
)

const errorOf = (field: string) => (problem.value?.field === field ? problem.value.message : '')

async function save() {
  saving.value = true
  problem.value = null
  try {
    await withReauth(async () => {
      created.value = await call<{ token: string; item: ApiToken }>(
        'POST',
        '/api/v1/me/api-tokens',
        {
          organizationId: form.value.organizationId,
          name: form.value.name,
          scopes: form.value.scopes,
          expiresInDays: form.value.expiry === 'never' ? null : Number(form.value.expiry),
        },
      )
    })
    mode.value = 'created'
    void refresh()
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) {
      const f = failure(e)
      problem.value = { field: f.field ?? null, message: f.message }
    }
  } finally {
    saving.value = false
  }
}

/** Back to the list: the token is not kept in the page any longer. */
watch(open, (value) => {
  if (!value) created.value = null
})

const curl = computed(() =>
  created.value
    ? `curl -H "Authorization: Bearer ${created.value.token}" ${props.apiUrl}/api/v1/orgs/${created.value.item.organization.slug}/workspaces`
    : '',
)
const claudeCode = computed(() =>
  created.value && props.mcpUrl
    ? `claude mcp add --transport http feedway ${props.mcpUrl} --header "Authorization: Bearer ${created.value.token}"`
    : '',
)

// ---- the list
const scopesOf = (row: ApiToken) =>
  SCOPES.filter((s) => row.scopes.includes(s)).map((s) => t(`agents.scopes.${s}.label`))
const detailOf = (row: ApiToken) =>
  [
    (data.value?.agencies.length ?? 0) > 1
      ? t('agents.list.in', { agency: row.organization.name })
      : null,
    row.expiresAt
      ? t('agents.tokens.expires', { date: formatDate(row.expiresAt) })
      : t('agents.tokens.noExpiry'),
    row.lastUsedAt
      ? t('agents.list.lastUsed', { date: formatRelative(row.lastUsedAt) })
      : t('agents.list.neverUsed'),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')

// ---- revoke, with a confirmation
const revoking = ref<ApiToken | null>(null)
const revokeOpen = computed({
  get: () => revoking.value !== null,
  set: (value) => {
    if (!value) revoking.value = null
  },
})
const revokeBusy = ref(false)
const revokeProblem = ref<string | null>(null)
async function revoke() {
  const row = revoking.value
  if (!row) return
  revokeBusy.value = true
  revokeProblem.value = null
  try {
    await call('DELETE', `/api/v1/me/api-tokens/${encodeURIComponent(row.id)}`)
    revoking.value = null
    useNotice().show({ message: t('agents.tokens.revoked', { name: row.name }) })
    void refresh()
  } catch (e) {
    revokeProblem.value = failure(e).message
    revoking.value = null
  } finally {
    revokeBusy.value = false
  }
}

// a side panel; on a phone a sheet from the bottom, as the client's links
const phone = ref(false)
let phoneQuery: MediaQueryList | null = null
const onPhone = () => (phone.value = phoneQuery?.matches ?? false)
onMounted(() => {
  phoneQuery = window.matchMedia('(max-width: 63.99rem)')
  onPhone()
  phoneQuery.addEventListener('change', onPhone)
})
onBeforeUnmount(() => phoneQuery?.removeEventListener('change', onPhone))
const ui = computed(() => ({
  overlay: 'bg-[rgb(36_35_33/0.4)]',
  content: phone.value
    ? 'max-h-[88dvh] rounded-t-2xl border border-b-0 border-(--app-border) bg-(--app-surface) ring-0'
    : 'md:max-w-[28rem] border-s border-(--app-border) bg-(--app-surface) ring-0',
  header: 'min-h-14 py-0 pr-12 pl-5 border-b border-(--app-border)',
  title: 'truncate font-display text-base/[22px] font-semibold tracking-[-0.01em]',
  close: 'top-7 end-3 -translate-y-1/2',
  description: 'sr-only',
  body: 'p-5 sm:p-5',
  footer:
    'justify-end gap-2 border-t border-(--app-border) px-5 py-3.5 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]',
}))
const expiryOptions = computed(() =>
  EXPIRIES.map((value) => ({ value, label: t(`agents.tokens.expiry.${value}`) })),
)
const agencyOptions = computed(() => usable.value.map((a) => ({ value: a.id, label: a.name })))
</script>

<template>
  <SettingsGroup :title="$t('agents.tokens.title')">
    <template #aside>
      <UButton
        v-if="data && usable.length > 0"
        color="neutral"
        variant="outline"
        icon="i-lucide-plus"
        size="sm"
        data-token-new
        @click="start"
        >{{ $t('agents.tokens.new') }}</UButton
      >
    </template>
    <div class="border-b border-(--app-border) px-4 py-3">
      <p class="text-(--app-text-muted)">{{ $t('agents.tokens.intro') }}</p>
    </div>
    <ListSkeleton v-if="!data && !error" :rows="1" />
    <LoadFailed v-else-if="error" :text="$t('agents.tokens.loadError')" @retry="refresh()" />
    <template v-else-if="data">
      <p v-if="usable.length === 0" class="px-4 py-3 text-(--app-text-muted)" data-token-off>
        {{ data.agencies.length === 0 ? $t('agents.tokens.noAgency') : $t('agents.tokens.allOff') }}
      </p>
      <p
        v-else-if="data.items.length === 0"
        class="px-4 py-3 text-(--app-text-muted)"
        data-token-empty
      >
        {{ $t('agents.tokens.empty') }}
      </p>
      <ul v-if="data.items.length > 0" :aria-label="$t('agents.tokens.title')" data-token-list>
        <li
          v-for="row in data.items"
          :key="row.id"
          class="flex min-h-15 items-center gap-3 border-t border-(--app-border) px-4 py-3 first:border-t-0"
          data-token-row
        >
          <UIcon
            name="i-lucide-key-round"
            class="size-5 shrink-0 text-(--app-text-muted)"
            aria-hidden="true"
          />
          <div class="grid min-w-0 flex-1 gap-0.5">
            <p class="truncate font-medium">{{ row.name }}</p>
            <p class="text-detail">{{ scopesOf(row).join(' · ') }}</p>
            <p class="text-detail text-(--app-text-muted)">{{ detailOf(row) }}</p>
          </div>
          <RowActions
            :name="row.name"
            :items="[
              {
                label: $t('agents.tokens.revoke'),
                icon: 'i-lucide-ban',
                color: 'error',
                onSelect: () => {
                  revokeProblem = null
                  revoking = row
                },
              },
            ]"
          />
        </li>
      </ul>
    </template>
  </SettingsGroup>
  <p v-if="revokeProblem" role="alert" class="text-(--app-danger)">{{ revokeProblem }}</p>

  <USlideover
    v-model:open="open"
    :side="phone ? 'bottom' : 'right'"
    :title="mode === 'created' ? $t('agents.tokens.created.title') : $t('agents.tokens.form.title')"
    :description="$t('agents.tokens.intro')"
    :ui="ui"
  >
    <template #body>
      <form
        v-if="mode === 'form'"
        id="token-form"
        class="grid gap-5"
        novalidate
        data-token-form
        @submit.prevent="save"
      >
        <UFormField
          :label="$t('agents.tokens.form.name')"
          :help="$t('agents.tokens.form.nameHelp')"
          name="token-name"
          :error="errorOf('name')"
        >
          <UInput v-model="form.name" class="w-full" maxlength="60" autocomplete="off" />
        </UFormField>
        <UFormField
          v-if="agencyOptions.length > 1"
          :label="$t('agents.tokens.form.agency')"
          name="token-agency"
        >
          <USelect v-model="form.organizationId" :items="agencyOptions" class="w-full" />
        </UFormField>
        <p v-else class="text-(--app-text-muted)">
          {{ $t('agents.tokens.form.onlyAgency', { agency: agency?.name ?? '' }) }}
        </p>
        <fieldset class="grid min-w-0 gap-3">
          <legend class="mb-1.5 font-medium">{{ $t('agents.consent.permissions') }}</legend>
          <UCheckbox
            v-for="scope in SCOPES"
            :key="scope"
            :model-value="form.scopes.includes(scope)"
            :disabled="scope === 'read' || !allowed(scope)"
            :label="$t(`agents.scopes.${scope}.label`)"
            :description="
              allowed(scope) ? $t(`agents.scopes.${scope}.hint`) : $t('agents.consent.notAllowed')
            "
            @update:model-value="(on) => toggle(scope, on === true)"
          />
          <p v-if="errorOf('scopes')" role="alert" class="text-detail text-(--app-danger)">
            {{ errorOf('scopes') }}
          </p>
        </fieldset>
        <UFormField
          :label="$t('agents.tokens.form.expiry')"
          name="token-expiry"
          :error="errorOf('expiresInDays')"
        >
          <USelect v-model="form.expiry" :items="expiryOptions" class="w-full" />
        </UFormField>
        <p class="text-detail text-(--app-text-muted)">{{ $t('agents.tokens.form.ends') }}</p>
        <p
          v-if="problem && !['name', 'scopes', 'expiresInDays'].includes(problem.field ?? '')"
          role="alert"
          class="text-(--app-danger)"
        >
          {{ problem.message }}
        </p>
      </form>
      <div v-else-if="created" class="grid gap-5" data-token-created>
        <p class="flex gap-2 font-medium">
          <UIcon
            name="i-lucide-triangle-alert"
            class="mt-0.5 size-4 shrink-0 text-(--app-warning)"
            aria-hidden="true"
          />
          {{ $t('agents.tokens.created.once') }}
        </p>
        <CopyLinkField
          :url="created.token"
          :label="$t('agents.tokens.created.token', { name: created.item.name })"
          :copied="t('agents.tokens.created.copied')"
        />
        <div class="grid gap-2">
          <p>{{ $t('agents.tokens.created.api') }}</p>
          <code
            class="block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all"
            >{{ curl }}</code
          >
        </div>
        <div v-if="claudeCode" class="grid gap-2">
          <p>{{ $t('agents.tokens.created.mcp') }}</p>
          <code
            class="block rounded-control border border-(--app-border) bg-(--app-bg) px-3 py-2 font-mono text-detail break-all"
            >{{ claudeCode }}</code
          >
        </div>
        <p class="text-detail text-(--app-text-muted)">
          {{ $t('agents.tokens.created.docs') }}
          <a
            :href="`${apiUrl}/api/v1/openapi.json`"
            target="_blank"
            rel="noopener"
            class="underline underline-offset-3"
            >openapi.json</a
          >
        </p>
      </div>
    </template>
    <template #footer>
      <template v-if="mode === 'form'">
        <UButton color="neutral" variant="outline" @click="open = false">{{
          $t('security.cancel')
        }}</UButton>
        <UButton type="submit" form="token-form" :loading="saving">{{
          $t('agents.tokens.form.create')
        }}</UButton>
      </template>
      <UButton v-else @click="open = false">{{ $t('agents.tokens.created.done') }}</UButton>
    </template>
  </USlideover>

  <UModal
    v-model:open="revokeOpen"
    :title="$t('agents.tokens.confirmTitle', { name: revoking?.name ?? '' })"
    :description="$t('agents.tokens.confirmText')"
  >
    <template #footer>
      <div class="flex flex-wrap gap-3">
        <UButton color="error" :loading="revokeBusy" @click="revoke">
          {{ $t('agents.tokens.revoke') }}
        </UButton>
        <UButton color="neutral" variant="outline" @click="revokeOpen = false">
          {{ $t('security.cancel') }}
        </UButton>
      </div>
    </template>
  </UModal>
  <ReauthDialog
    v-model:open="reauthOpen"
    :passkeys="factors?.passkeys.length ?? 0"
    @done="reauthDone"
  />
</template>
