<script setup lang="ts">
import type { ImportableAccount, MetaIntegration } from '@app/contracts'
import type { TokenSaved } from '~/components/SystemUserTokenDialog.vue'

definePageMeta({ layout: 'agency' })

/**
 * «Aggiungi account» (spec §8.2, RF-03), in Impostazioni → Integrazioni → Meta (plan 04 Task 6c): it starts from "is the account already in your Business
 * Manager?". Every way ends with the system user seeing it, then the accounts to import. The
 * unified login waits for the public version (plan 03, Task 7).
 */
type Answer = 'own' | 'client' | 'personal'
type ConnectionStatus = 'pending' | 'active' | 'expired' | 'revoked'

const org = useOrganization()
const context = useContextQuery()
const metaPage = computed(() => ({
  path: org.to('/impostazioni/integrazioni/meta'),
  query: context.value,
}))
const { t } = useI18n()
const { call, failure } = useApi()
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()

useHead({ title: () => t('addAccount.title') })
if (!org.may.value.manageAccounts)
  throw createError({ statusCode: 404, statusMessage: 'Not Found' })

const {
  data: app,
  status: appStatus,
  error: appError,
  refresh: refreshApp,
} = useFetch<{ integration: MetaIntegration | null }>(() => org.api('/integrations/meta'), {
  key: () => `meta-integration-${org.slug.value}`,
  server: false,
  lazy: true,
})
const integration = computed(() => app.value?.integration ?? null)
const businessId = computed(() => integration.value?.businessId ?? null)

// the system users connected, a new one without accounts too
const {
  data: connections,
  status: connectionsStatus,
  error: connectionsError,
  refresh: refreshConnections,
} = useFetch<{
  items: { id: string; kind: string; status: ConnectionStatus; createdAt: string }[]
}>(() => org.api('/connections'), {
  key: () => `connections-${org.slug.value}`,
  server: false,
  lazy: true,
})
const systemUsers = computed(() =>
  (connections.value?.items ?? []).filter(
    (c) => c.kind === 'meta_system_user' && (c.status === 'active' || c.status === 'pending'),
  ),
)
const chosenConnection = ref<string | null>(null)
const connectionId = computed(
  () =>
    systemUsers.value.find((c) => c.id === chosenConnection.value)?.id ??
    systemUsers.value[0]?.id ??
    null,
)
const connectionItems = computed(() =>
  systemUsers.value.map((c) => ({
    label: t('addAccount.systemUserSince', { when: formatDate(c.createdAt) }),
    value: c.id,
  })),
)

const answer = ref<Answer | undefined>(undefined)
const answers = computed(() =>
  (['own', 'client', 'personal'] as const).map((value) => ({
    value,
    label: t(`addAccount.answer.${value}`),
    description: t(`addAccount.answerHelp.${value}`),
  })),
)

const agencyName = computed(() => org.organization.value?.name ?? '')
const clientMessage = computed(() =>
  t('addAccount.client.message', {
    agency: agencyName.value,
    businessId: businessId.value ?? t('addAccount.client.businessIdMissing'),
  }),
)
const systemUsersUrl = computed(() => metaBusinessUrl('system-users', businessId.value))

const found = ref<ImportableAccount[] | null>(null)
const search = reactive({ sending: false, problem: '' })

async function findAccounts() {
  const id = connectionId.value
  if (id === null) return
  Object.assign(search, { sending: true, problem: '' })
  try {
    const r = await call<{ accounts: ImportableAccount[] }>(
      'GET',
      org.api(`/connections/${id}/importable`),
    )
    found.value = r.accounts
  } catch (e) {
    search.problem = failure(e).message
  } finally {
    search.sending = false
  }
}

// another system user sees other accounts: what was found belongs to the previous one
function chooseConnection(id: string) {
  chosenConnection.value = id
  found.value = null
  search.problem = ''
}

const tokenOpen = ref(false)
async function tokenDone(_outcome: 'connected' | 'replaced', saved: TokenSaved) {
  await refreshConnections()
  chosenConnection.value = saved.connection.id
  found.value = saved.accounts
}

function searchAgain() {
  return findAccounts()
}

/** «Abbina ai clienti» goes on to Clienti: the lists left behind are fresh when the person is back. */
async function importedDone() {
  await Promise.all([refreshConnections(), refreshNuxtData(`accounts-${org.slug.value}`)])
}

const passkeys = computed(() => org.me.value?.secondFactor.passkeys ?? 0)
</script>

<template>
  <SettingsShell>
    <div class="flex flex-col gap-section">
      <!-- the head of the Meta page (screen 25): the way back, small, then the title -->
      <div class="-mb-4 grid gap-1">
        <NuxtLink
          :to="metaPage"
          class="mb-1 inline-flex items-center gap-1.5 justify-self-start text-detail text-(--app-text-muted) hover:text-(--app-text)"
        >
          <UIcon name="i-lucide-arrow-left" class="size-3.5" aria-hidden="true" />
          {{ $t('addAccount.back') }}
        </NuxtLink>
        <h2 class="font-display text-lg font-semibold tracking-[-0.01em]">
          {{ $t('addAccount.title') }}
        </h2>
        <p class="text-detail text-(--app-text-muted)">{{ $t('addAccount.explain') }}</p>
      </div>

      <p
        v-if="!app && !appError && (appStatus === 'pending' || appStatus === 'idle')"
        role="status"
      >
        {{ $t('account.loading') }}
      </p>
      <div v-else-if="appError" role="alert" class="space-y-3">
        <p class="flex items-center gap-2 text-(--app-danger)">
          <UIcon name="i-lucide-triangle-alert" aria-hidden="true" />
          {{ $t('account.loadError') }}
        </p>
        <UButton
          class="min-h-control"
          color="neutral"
          variant="outline"
          @click="() => refreshApp()"
        >
          {{ $t('account.retry') }}
        </UButton>
      </div>

      <EmptyState
        v-else-if="integration === null"
        icon="i-lucide-plug"
        :title="$t('addAccount.noApp')"
        :text="
          org.may.value.editSettings ? $t('addAccount.noAppOwner') : $t('addAccount.noAppAdmin')
        "
      >
        <NuxtLink v-if="org.may.value.editSettings" :to="metaPage" class="underline">
          {{ $t('addAccount.noAppLink') }}
        </NuxtLink>
      </EmptyState>

      <template v-else>
        <section
          aria-labelledby="add-question"
          class="space-y-4 rounded-card border border-(--app-border) bg-(--app-surface) p-4"
        >
          <h3 id="add-question" class="text-base font-semibold">{{ $t('addAccount.question') }}</h3>
          <URadioGroup
            v-model="answer"
            :items="answers"
            :aria-label="$t('addAccount.question')"
            :ui="{ item: 'min-h-11' }"
          />
        </section>

        <section
          v-if="answer === 'personal'"
          aria-labelledby="add-personal"
          class="space-y-3 rounded-card border border-(--app-border) bg-(--app-surface) p-4"
        >
          <h3 id="add-personal" class="text-base font-semibold">
            {{ $t('addAccount.personal.title') }}
          </h3>
          <ol class="list-decimal space-y-2 pl-5">
            <li>{{ $t('addAccount.personal.step1') }}</li>
            <li>{{ $t('addAccount.personal.step2') }}</li>
            <li>{{ $t('addAccount.personal.step3') }}</li>
          </ol>
        </section>

        <section
          v-if="answer === 'client'"
          aria-labelledby="add-client"
          class="space-y-3 rounded-card border border-(--app-border) bg-(--app-surface) p-4"
        >
          <h3 id="add-client" class="text-base font-semibold">
            {{ $t('addAccount.client.title') }}
          </h3>
          <p>{{ $t('addAccount.client.explain') }}</p>
          <p v-if="businessId === null" class="flex items-start gap-2.5">
            <span
              class="mt-[7px] size-2 shrink-0 rounded-full bg-(--app-warning-dot) ring-3 ring-(--app-warning-soft)"
              aria-hidden="true"
            />
            <span>
              {{
                org.may.value.editSettings
                  ? $t('addAccount.client.noBusinessIdOwner')
                  : $t('addAccount.client.noBusinessIdAdmin')
              }}
              <NuxtLink v-if="org.may.value.editSettings" :to="metaPage" class="underline">
                {{ $t('addAccount.noAppLink') }}
              </NuxtLink></span
            >
          </p>
          <CopyLinkField
            :url="clientMessage"
            :label="$t('addAccount.client.messageLabel')"
            :copied="$t('addAccount.client.copied')"
            multiline
          />
        </section>

        <section
          v-if="answer === 'own' || answer === 'client'"
          aria-labelledby="add-assign"
          class="space-y-3 rounded-card border border-(--app-border) bg-(--app-surface) p-4"
        >
          <h3 id="add-assign" class="text-base font-semibold">
            {{
              answer === 'client'
                ? $t('addAccount.assign.titleClient')
                : $t('addAccount.assign.title')
            }}
          </h3>
          <ol class="list-decimal space-y-2 pl-5">
            <li v-if="answer === 'client'">{{ $t('addAccount.assign.accepted') }}</li>
            <li>
              {{ $t('addAccount.assign.open') }}
              <a :href="systemUsersUrl" target="_blank" rel="noopener noreferrer" class="underline">
                {{ $t('addAccount.assign.systemUsers') }}
                <span class="sr-only">{{ $t('addAccount.newTab') }}</span>
              </a>
            </li>
            <li>{{ $t('addAccount.assign.assets') }}</li>
            <li>{{ $t('addAccount.assign.full') }}</li>
            <li>{{ $t('addAccount.assign.find') }}</li>
          </ol>

          <div class="space-y-3 border-t border-(--app-border) pt-4">
            <div v-if="connectionsError" role="alert" class="space-y-3">
              <p class="text-(--app-danger)">{{ $t('addAccount.connectionsError') }}</p>
              <UButton
                class="min-h-control"
                color="neutral"
                variant="outline"
                @click="() => refreshConnections()"
              >
                {{ $t('account.retry') }}
              </UButton>
            </div>
            <p
              v-else-if="
                !connections && (connectionsStatus === 'pending' || connectionsStatus === 'idle')
              "
              role="status"
            >
              {{ $t('account.loading') }}
            </p>
            <template v-else-if="connectionId === null">
              <p>{{ $t('addAccount.noSystemUser') }}</p>
              <UButton
                class="min-h-control"
                color="neutral"
                variant="outline"
                icon="i-lucide-key-round"
                @click="tokenOpen = true"
              >
                {{ $t('addAccount.connectSystemUser') }}
              </UButton>
            </template>
            <template v-else>
              <UFormField
                v-if="connectionItems.length > 1"
                :label="$t('addAccount.whichSystemUser')"
                name="connection"
              >
                <USelect
                  :model-value="connectionId"
                  :items="connectionItems"
                  class="w-full sm:w-72"
                  size="xl"
                  @update:model-value="chooseConnection($event as string)"
                />
              </UFormField>
              <div class="flex flex-wrap gap-3">
                <UButton
                  class="min-h-control"
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-search"
                  :loading="search.sending"
                  @click="searchAgain"
                >
                  {{ $t('addAccount.search') }}
                </UButton>
                <UButton
                  class="min-h-control"
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-key-round"
                  @click="tokenOpen = true"
                >
                  {{ $t('addAccount.otherSystemUser') }}
                </UButton>
              </div>
            </template>
            <p v-if="search.problem" role="alert" class="text-(--app-danger)">
              {{ search.problem }}
            </p>
          </div>

          <MatchClients
            v-if="found !== null && connectionId !== null"
            :accounts="found"
            :path="org.api(`/connections/${connectionId}/import`)"
            :heading-level="4"
            @done="importedDone"
            @revived="importedDone"
          />
        </section>

        <SystemUserTokenDialog
          v-model:open="tokenOpen"
          :title="$t('addAccount.connectSystemUser')"
          :with-reauth="withReauth"
          :path="org.api('/connections/system-user')"
          @done="tokenDone"
        />
        <ReauthDialog v-model:open="reauthOpen" :passkeys="passkeys" @done="reauthDone" />
      </template>
    </div>
  </SettingsShell>
</template>
