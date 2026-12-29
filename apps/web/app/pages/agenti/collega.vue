<script setup lang="ts">
/**
 * «Collega un agente» (plan 10 Task M2, spec agenti e MCP §4.6): where the authorization server
 * sends the browser when a chat asks to connect. The person chooses the agency the agent works in
 * and what it may do; «Pubblicare subito» is never ticked unless they tick it. The signed request
 * is the address's query, read as it is and sent back in the body, never in a log.
 */
definePageMeta({ layout: 'auth' })

type Scope = 'read' | 'drafts' | 'schedule' | 'publish'
interface Agency {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  role: string
  agentsEnabled: boolean
  maxScope: Scope
}
interface ConsentRequest {
  client: { name: string; host: string; local: boolean; known: boolean }
  requested: Scope[]
  ticked: Scope[]
  agencies: Agency[]
  reauthRequired: boolean
}

const { t } = useI18n()
const { call, failure } = useApi()
const org = useOrganization()
const tabAgency = useState<string>('agency-slug', () => '')
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()

const ORDER: Scope[] = ['read', 'drafts', 'schedule', 'publish']
const rank = (s: Scope) => ORDER.indexOf(s)

const request = ref<ConsentRequest | null>(null)
const oauthQuery = ref('')
/** Why the page cannot ask anything: the request is gone, the server is not set up, … */
const blocked = ref<'invalid' | 'notConfigured' | 'noAgencies' | 'allOff' | 'loadError' | null>(
  null,
)
const agencyId = ref('')
const chosen = ref<Scope[]>([])
const sending = ref<'accept' | 'refuse' | null>(null)
const leaving = ref<'accept' | 'refuse' | null>(null)
const problem = ref<string | null>(null)

/**
 * How the page names the client: its declared name for Claude, ChatGPT and programs on this
 * computer; for any other domain the domain itself, since a declared name proves nothing there.
 */
const clientName = computed(() => {
  const c = request.value?.client
  if (!c) return ''
  return c.known ? c.name : c.host
})

useHead({
  title: () =>
    request.value
      ? t('agents.consent.title', { client: clientName.value })
      : t('agents.consent.loading'),
})

const agency = computed(() => request.value?.agencies.find((a) => a.id === agencyId.value) ?? null)
const allowed = (s: Scope) => (agency.value ? rank(s) <= rank(agency.value.maxScope) : false)

async function load() {
  blocked.value = null
  problem.value = null
  // the query exactly as the server signed it: no parsing, no re-encoding
  oauthQuery.value = window.location.search.replace(/^\?/, '')
  try {
    const r = await call<ConsentRequest>('POST', '/api/v1/agents/consent/read', {
      oauthQuery: oauthQuery.value,
    })
    const usable = r.agencies.filter((a) => a.agentsEnabled)
    if (r.agencies.length === 0) blocked.value = 'noAgencies'
    else if (usable.length === 0) blocked.value = 'allOff'
    // the agency of this tab, of this device or the person's last, where the agents work; else
    // the first that allows them
    const preferred = preferredAgency(usable, [tabAgency.value, deviceAgency(), org.slug.value])
    agencyId.value = preferred?.id ?? ''
    request.value = r
    chosen.value = r.ticked.filter((s) => r.requested.includes(s))
  } catch (e) {
    const f = failure(e)
    if (f.code === 'LINK_INVALID' || f.status === 400 || f.status === 404) blocked.value = 'invalid'
    else if (f.status === 409) blocked.value = 'notConfigured'
    else blocked.value = 'loadError'
  }
}
onMounted(load)

// another agency may allow less: what it does not allow is unticked, never kept hidden
watch(agencyId, () => {
  chosen.value = chosen.value.filter(allowed)
})

function toggle(s: Scope, on: boolean) {
  chosen.value = on
    ? ORDER.filter((x) => x === s || chosen.value.includes(x))
    : chosen.value.filter((x) => x !== s)
}

async function answer(accept: boolean) {
  const r = request.value
  if (!r) return
  // «Collega» stays pressable (aria-disabled): without an agency it says so and leads there
  if (accept && !canAccept.value) {
    problem.value = t(
      agency.value === null ? 'agents.consent.pickAgency' : 'agents.consent.agencyOff',
    )
    document.querySelector<HTMLInputElement>('[data-consent-agency] input:not(:disabled)')?.focus()
    return
  }
  sending.value = accept ? 'accept' : 'refuse'
  problem.value = null
  try {
    let redirectUrl = ''
    const send = async () => {
      const answer = await call<{ redirectUrl: string }>('POST', '/api/v1/agents/consent', {
        oauthQuery: oauthQuery.value,
        accept,
        // a refusal names no agency: a person in none can still say no
        organizationId: accept ? agencyId.value : null,
        scopes: accept ? chosen.value : [],
      })
      redirectUrl = answer.redirectUrl
    }
    if (accept) await withReauth(send)
    else await send()
    leaving.value = accept ? 'accept' : 'refuse'
    window.location.assign(redirectUrl)
  } catch (e) {
    if (e instanceof ReauthCancelled) return
    const f = failure(e)
    if (f.code === 'LINK_INVALID') blocked.value = 'invalid'
    else problem.value = f.message
  } finally {
    sending.value = null
  }
}

const passkeys = computed(() => org.me.value?.secondFactor.passkeys ?? 0)
const canAccept = computed(
  () => agency.value !== null && agency.value.agentsEnabled && chosen.value.includes('read'),
)
</script>

<template>
  <!-- what stops the page: a title, one sentence, and the way back -->
  <div v-if="blocked" class="grid gap-4 text-center" data-consent-blocked :data-reason="blocked">
    <h1>
      {{
        blocked === 'loadError'
          ? $t('agents.consent.loadError')
          : $t(`agents.consent.${blocked}.title`)
      }}
    </h1>
    <p v-if="blocked !== 'loadError'" class="text-detail text-(--app-text-muted)">
      {{ $t(`agents.consent.${blocked}.text`) }}
    </p>
    <p v-if="problem" role="alert" class="text-detail text-(--app-danger)">{{ problem }}</p>
    <div class="flex flex-wrap justify-center gap-3">
      <UButton
        v-if="blocked === 'loadError'"
        color="neutral"
        variant="outline"
        class="h-11"
        @click="load"
      >
        {{ $t('account.retry') }}
      </UButton>
      <UButton
        v-if="blocked === 'allOff' || blocked === 'noAgencies'"
        color="neutral"
        variant="outline"
        class="h-11"
        :loading="sending === 'refuse'"
        @click="answer(false)"
      >
        {{ $t('agents.consent.refuse') }}
      </UButton>
      <UButton v-else to="/" color="neutral" variant="outline" class="h-11">
        {{ $t('agents.consent.home') }}
      </UButton>
    </div>
  </div>

  <p v-else-if="!request" role="status" class="text-center text-detail text-(--app-text-muted)">
    {{ $t('agents.consent.loading') }}
  </p>

  <p v-else-if="leaving" role="status" class="text-center" data-consent-leaving>
    {{
      leaving === 'accept'
        ? $t('agents.consent.back', { client: clientName })
        : $t('agents.consent.refused', { client: clientName })
    }}
  </p>

  <form v-else class="grid gap-7" novalidate data-consent @submit.prevent="answer(true)">
    <header class="grid justify-items-center gap-3 text-center">
      <span
        class="flex size-12 items-center justify-center rounded-card border border-(--app-border) bg-(--app-surface)"
        aria-hidden="true"
      >
        <UIcon name="i-lucide-bot" class="size-6" />
      </span>
      <h1>{{ $t('agents.consent.title', { client: clientName }) }}</h1>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('agents.consent.lead', { client: clientName }) }}
      </p>
      <p
        class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-(--app-border) bg-(--app-surface) px-3 py-1 text-detail"
        data-consent-client
      >
        <UIcon
          :name="request.client.local ? 'i-lucide-laptop' : 'i-lucide-globe'"
          class="size-3.5 shrink-0 text-(--app-text-muted)"
          aria-hidden="true"
        />
        <span class="truncate">
          {{
            request.client.local
              ? $t('agents.consent.local')
              : $t('agents.consent.from', { host: request.client.host })
          }}
        </span>
      </p>
    </header>

    <!-- a client from an unknown domain may call itself «Claude»: say so before anything else -->
    <div
      v-if="!request.client.known"
      role="note"
      class="flex gap-3 rounded-card border border-(--app-warning-dot) bg-(--app-warning-soft) px-4 py-3"
      data-consent-unknown
    >
      <UIcon
        name="i-lucide-triangle-alert"
        class="mt-0.5 size-4 shrink-0 text-(--app-warning-dot)"
        aria-hidden="true"
      />
      <div class="grid min-w-0 gap-1">
        <p class="font-semibold">{{ $t('agents.consent.unknown.title') }}</p>
        <p class="text-detail">
          {{ $t('agents.consent.unknown.text', { name: request.client.name }) }}
        </p>
      </div>
    </div>

    <!-- the agency: a choice only when there is one to make -->
    <fieldset class="grid min-w-0 gap-2.5" data-consent-agency>
      <legend class="mb-2.5 font-semibold">{{ $t('agents.consent.agency') }}</legend>
      <p v-if="request.agencies.length === 1 && agency" class="flex items-center gap-3">
        <AgencyLogo :name="agency.name" :src="agency.logoUrl" />
        <span>{{ $t('agents.consent.onlyAgency', { agency: agency.name }) }}</span>
      </p>
      <template v-else>
        <label
          v-for="a in request.agencies"
          :key="a.id"
          class="flex min-h-14 items-center gap-3 rounded-card border bg-(--app-surface) px-3.5 py-2.5 transition-colors duration-150"
          :class="[
            agencyId === a.id ? 'border-(--app-text)' : 'border-(--app-border)',
            a.agentsEnabled ? 'cursor-pointer hover:border-(--app-text-muted)' : 'opacity-60',
          ]"
        >
          <input
            v-model="agencyId"
            type="radio"
            name="agency"
            :value="a.id"
            :disabled="!a.agentsEnabled"
            class="size-4 shrink-0 accent-(--app-text)"
          />
          <AgencyLogo :name="a.name" :src="a.logoUrl" />
          <span class="grid min-w-0 flex-1">
            <span class="truncate font-medium">{{ a.name }}</span>
            <span v-if="!a.agentsEnabled" class="text-detail text-(--app-text-muted)">
              {{ $t('agents.consent.agencyOff') }}
            </span>
          </span>
        </label>
        <p class="text-detail text-(--app-text-muted)">{{ $t('agents.consent.agencyHint') }}</p>
      </template>
    </fieldset>

    <!-- what it may do: only what the agent asked, in the agency's limit -->
    <fieldset class="grid min-w-0" data-consent-scopes>
      <legend class="mb-2.5 font-semibold">{{ $t('agents.consent.permissions') }}</legend>
      <div class="rounded-card border border-(--app-border) bg-(--app-surface)">
        <label
          v-for="s in request.requested"
          :key="s"
          class="flex min-h-15 gap-3 border-t border-(--app-border) px-4 py-3 first:border-t-0"
          :class="s === 'read' || !allowed(s) ? '' : 'cursor-pointer'"
          :data-scope="s"
        >
          <input
            type="checkbox"
            :checked="chosen.includes(s)"
            :disabled="s === 'read' || !allowed(s)"
            class="mt-1 size-4 shrink-0 accent-(--app-text)"
            :aria-describedby="`scope-${s}-hint`"
            @change="toggle(s, ($event.target as HTMLInputElement).checked)"
          />
          <span class="grid min-w-0 flex-1 gap-0.5">
            <span class="flex flex-wrap items-center gap-x-2 font-medium">
              {{ $t(`agents.scopes.${s}.label`) }}
              <span v-if="s === 'read'" class="text-detail font-normal text-(--app-text-muted)">
                {{ $t('agents.consent.always') }}
              </span>
            </span>
            <span :id="`scope-${s}-hint`" class="text-detail text-(--app-text-muted)">
              {{ allowed(s) ? $t(`agents.scopes.${s}.hint`) : $t('agents.consent.notAllowed') }}
            </span>
          </span>
        </label>
      </div>
    </fieldset>

    <div class="grid gap-3">
      <p v-if="problem" role="alert" class="text-detail text-(--app-danger)">{{ problem }}</p>
      <UButton
        type="submit"
        block
        class="h-11 font-semibold"
        :loading="sending === 'accept'"
        :disabled="sending !== null"
        :aria-disabled="!canAccept || undefined"
      >
        {{ $t('agents.consent.accept') }}
      </UButton>
      <UButton
        block
        color="neutral"
        variant="outline"
        class="h-11 bg-(--app-surface)"
        :loading="sending === 'refuse'"
        :disabled="sending !== null"
        @click="answer(false)"
      >
        {{ $t('agents.consent.refuse') }}
      </UButton>
      <p class="text-center text-detail text-(--app-text-muted)">
        {{ $t('agents.consent.after') }}
      </p>
    </div>
  </form>
  <ReauthDialog v-model:open="reauthOpen" :passkeys="passkeys" @done="reauthDone" />
</template>
