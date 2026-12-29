<script setup lang="ts">
import type { MetaReminder } from '@app/contracts'

/**
 * «Da sistemare» in Integrazioni → Meta (spec §8.4, RF-21): what Meta wants done and the
 * permissions the token lacks, one `ProblemRow` each, with the way to Meta where it is done there
 * and «Sostituisci token» where a new token is what it takes.
 */
const props = withDefaults(
  defineProps<{
    items: MetaReminder[]
    appId?: string | null
    /** some system user lacks the permissions of the cover of the reels on Facebook */
    cover?: boolean
    /** … or those of the statistics */
    insights?: boolean
  }>(),
  { appId: null, cover: false, insights: false },
)
defineEmits<{ replaceToken: [] }>()
const { t } = useI18n()

const day = (localDate: string) => formatDate(localDate)
const when = (daysLeft: number) =>
  daysLeft === 0 ? t('metaReminders.today') : t('metaReminders.inDays', { n: daysLeft }, daysLeft)

/** The app's page on Meta for developers, where the checkup and the keys are. */
const appUrl = computed(() =>
  props.appId && /^\d{1,64}$/.test(props.appId)
    ? `https://developers.facebook.com/apps/${props.appId}/`
    : 'https://developers.facebook.com/apps/',
)
/** Past due or refused: what stops the publishing now is red, the rest is amber. */
const urgent = (r: MetaReminder) =>
  r.kind === 'app_rejected' ||
  r.kind === 'access_revoked' ||
  (r.kind === 'token_expiring'
    ? new Date(r.expiresAt).getTime() <= Date.now()
    : 'daysLeft' in r && r.daysLeft < 0)

type Fix = 'meta' | 'token' | null
const rows = computed(() => [
  ...props.items.map((r) => {
    const { key, params } = wordsOf(r)
    // what is done on Meta's own pages gets the way there; a broken token has «Ricollega» below
    const fix: Fix = r.kind === 'data_use_checkup' || r.kind === 'app_rejected' ? 'meta' : null
    return {
      key: `reminder-${key}-${JSON.stringify(params)}`,
      title: t(`metaReminders.${key}.title`, params),
      detail: t(`metaReminders.${key}.detail`, params),
      tone: urgent(r) ? ('danger' as const) : ('warning' as const),
      fix,
    }
  }),
  // after them: publishing works without these permissions
  ...(['cover', 'insights'] as const)
    .filter((k) => props[k])
    .map((k) => ({
      key: k,
      title: t(`metaReminders.${k}.title`),
      detail: t(`metaReminders.${k}.detail`),
      tone: 'warning' as const,
      fix: 'token' as Fix,
    })),
])

function wordsOf(r: MetaReminder): { key: string; params: Record<string, string> } {
  switch (r.kind) {
    case 'app_rejected':
      return { key: 'appRejected', params: {} }
    case 'graph_version_sunset':
      return {
        key: r.daysLeft < 0 ? 'graphRetired' : 'graphSunset',
        params: { version: r.version, date: day(r.dueOn), when: when(r.daysLeft) },
      }
    case 'data_use_checkup':
      return {
        key: r.daysLeft < 0 ? 'checkupOverdue' : 'checkupDue',
        params: { date: day(r.dueOn), when: when(r.daysLeft) },
      }
    case 'access_revoked':
      return { key: 'accessRevoked', params: {} }
    case 'token_expiring':
      // the health check marks it expired later: until then it may already be past
      return {
        key: new Date(r.expiresAt).getTime() <= Date.now() ? 'tokenExpired' : 'tokenExpiring',
        params: { date: formatDate(r.expiresAt, { time: true }) },
      }
  }
}
</script>

<template>
  <SettingsGroup v-if="rows.length > 0" :title="$t('today.issues.title')" bare data-meta-reminders>
    <template #aside>
      <span class="text-detail text-(--app-text-muted) tabular-nums">{{ rows.length }}</span>
    </template>
    <ProblemList :label="$t('today.issues.title')">
      <ProblemRow
        v-for="row in rows"
        :key="row.key"
        :title="row.title"
        :detail="row.detail"
        :tone="row.tone"
        :data-reminder="row.key"
      >
        <UButton
          v-if="row.fix === 'meta'"
          :to="appUrl"
          target="_blank"
          rel="noopener noreferrer"
          color="neutral"
          variant="outline"
          size="sm"
        >
          {{ $t('metaReminders.openOnMeta') }}
          <span class="sr-only">{{ $t('addAccount.newTab') }}</span>
        </UButton>
        <UButton
          v-else-if="row.fix === 'token'"
          color="neutral"
          variant="outline"
          size="sm"
          @click="$emit('replaceToken')"
        >
          {{ $t('socialAccounts.replaceToken') }}
        </UButton>
      </ProblemRow>
    </ProblemList>
  </SettingsGroup>
</template>
