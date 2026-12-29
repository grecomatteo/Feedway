<script setup lang="ts">
import type { MetaIntegration, TelegramBot } from '@app/contracts'

/**
 * Impostazioni → Integrazioni (spec §8.3, plan 04 Task 6c): one entry per platform or service,
 * each with its state: Meta, and the Telegram bot of the notifications (plan 08 Scelta 8).
 */
definePageMeta({ layout: 'agency' })

type ConnectionStatus = 'pending' | 'active' | 'expired' | 'revoked'

const org = useOrganization()
const context = useContextQuery()
const { t } = useI18n()

useHead({ title: () => t('orgSettings.tabs.integrations') })
if (!org.may.value.viewSettings) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

const {
  data: app,
  error: appError,
  refresh: refreshApp,
} = useFetch<{ integration: MetaIntegration | null }>(() => org.api('/integrations/meta'), {
  key: () => `meta-integration-${org.slug.value}`,
  server: false,
  lazy: true,
})
const {
  data: connections,
  error: connectionsError,
  refresh: refreshConnections,
} = useFetch<{ items: { id: string; status: ConnectionStatus }[] }>(() => org.api('/connections'), {
  key: () => `connections-${org.slug.value}`,
  server: false,
  lazy: true,
  immediate: org.may.value.manageAccounts,
})

/**
 * The state of Meta: the app first, then the connections that need a hand; nothing when it works
 * (DESIGN.md «Stati»: the expected state is not written).
 */
const meta = computed<{ tone: 'success' | 'warning' | 'error' | 'neutral'; label: string } | null>(
  () => {
    if (appError.value) return null
    if (!app.value) return null
    const i = app.value.integration
    if (!i) return { tone: 'neutral', label: t('metaIntegration.notConfigured') }
    if (i.rejectedAt) return { tone: 'error', label: t('metaIntegration.rejected') }
    const broken = (connections.value?.items ?? []).filter(
      (c) => c.status === 'expired' || c.status === 'revoked',
    ).length
    if (broken > 0)
      return { tone: 'warning', label: t('integrations.reconnect', { n: broken }, broken) }
    if (!i.verifiedAt) return { tone: 'neutral', label: t('metaIntegration.notVerified') }
    return null
  },
)
const {
  data: telegram,
  error: telegramError,
  refresh: refreshTelegram,
} = useFetch<{ bot: TelegramBot | null }>(() => org.api('/integrations/telegram'), {
  key: () => `telegram-bot-${org.slug.value}`,
  server: false,
  lazy: true,
})
const telegramRefused = computed(() => !telegramError.value && !!telegram.value?.bot?.rejectedAt)
/** The agency's own bot, or the platform's: either way Telegram works (Scelta 8). */
const telegramDetail = computed(() => {
  if (telegramError.value || !telegram.value) return null
  const bot = telegram.value.bot
  return bot
    ? t('integrations.telegram.own', { name: bot.botUsername })
    : t('integrations.telegram.platform')
})
// the rows still lead to their pages: what is missing is the state, and it is said once
const failed = computed(() => !!appError.value || !!connectionsError.value || !!telegramError.value)
async function retry() {
  await Promise.all([
    ...(appError.value ? [refreshApp()] : []),
    ...(connectionsError.value ? [refreshConnections()] : []),
    ...(telegramError.value ? [refreshTelegram()] : []),
  ])
}
const metaDetail = computed(() => {
  const n = connections.value?.items.length
  return n === undefined ? null : t('integrations.connections', { n }, n)
})
</script>

<template>
  <SettingsShell>
    <!-- one group of rows like «Sicurezza» (screens 23–26): the platform, what it holds, its
         state as a dot and a word, the row leads to its page -->
    <SettingsGroup :title="$t('orgSettings.tabs.integrations')">
      <ul :aria-label="$t('orgSettings.tabs.integrations')">
        <li>
          <NuxtLink
            :to="{ path: org.to('/impostazioni/integrazioni/meta'), query: context }"
            class="group flex min-h-15 flex-wrap items-center gap-x-4 rounded-card px-4 py-3 hover:bg-(--app-nav-hover)"
          >
            <span class="min-w-0 flex-1">
              <span class="block font-semibold">{{ $t('metaIntegration.title') }}</span>
              <span class="block text-detail text-(--app-text-muted)">
                {{ $t('integrations.meta.explain') }}
                <template v-if="metaDetail"> · {{ metaDetail }}</template>
              </span>
            </span>
            <StatusDot
              v-if="meta"
              :tone="meta.tone === 'error' ? 'danger' : meta.tone"
              :label="meta.label"
              class="shrink-0 max-md:order-last max-md:basis-full"
              data-testid="meta-entry-state"
            />
            <UIcon
              name="i-lucide-chevron-right"
              class="size-4 shrink-0 text-(--app-text-muted)"
              aria-hidden="true"
            />
          </NuxtLink>
        </li>
        <li class="border-t border-(--app-border)">
          <NuxtLink
            :to="{ path: org.to('/impostazioni/integrazioni/telegram'), query: context }"
            class="group flex min-h-15 flex-wrap items-center gap-x-4 rounded-card px-4 py-3 hover:bg-(--app-nav-hover)"
          >
            <span class="min-w-0 flex-1">
              <span class="block font-semibold">{{ $t('telegramBot.title') }}</span>
              <span class="block text-detail text-(--app-text-muted)">
                {{ $t('integrations.telegram.explain')
                }}<template v-if="telegramDetail"> · {{ telegramDetail }}</template>
              </span>
            </span>
            <StatusDot
              v-if="telegramRefused"
              tone="danger"
              :label="$t('telegramBot.rejected')"
              class="shrink-0 max-md:order-last max-md:basis-full"
              data-testid="telegram-entry-state"
            />
            <UIcon
              name="i-lucide-chevron-right"
              class="size-4 shrink-0 text-(--app-text-muted)"
              aria-hidden="true"
            />
          </NuxtLink>
        </li>
      </ul>
      <LoadFailed
        v-if="failed"
        :text="$t('integrations.loadError')"
        class="rounded-none border-0 border-t bg-transparent!"
        @retry="retry()"
      />
    </SettingsGroup>
  </SettingsShell>
</template>
