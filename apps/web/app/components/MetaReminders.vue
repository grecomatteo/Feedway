<script setup lang="ts">
import type { MetaReminder } from '@app/contracts'

/**
 * «Da fare su Meta» in Integrazioni → Meta (spec §8.4, RF-21): one row per thing to do, with the
 * way to Meta where it is done there. A dot says how many, not a red box (review 1/12, n. 15).
 */
const props = defineProps<{ items: MetaReminder[]; appId?: string | null }>()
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

const lines = computed(() =>
  props.items.map((r) => {
    const text = lineOf(r)
    // what is done on Meta's own pages gets the way there; a token is replaced in Collegamenti
    const onMeta = r.kind === 'data_use_checkup' || r.kind === 'app_rejected'
    return { text, onMeta, urgent: urgent(r) }
  }),
)
const tone = computed(() => (lines.value.some((l) => l.urgent) ? 'danger' : 'warning'))

function lineOf(r: MetaReminder) {
  switch (r.kind) {
    case 'app_rejected':
      return t('metaReminders.appRejected')
    case 'graph_version_sunset':
      return r.daysLeft < 0
        ? t('metaReminders.graphRetired', { version: r.version, date: day(r.dueOn) })
        : t('metaReminders.graphSunset', {
            version: r.version,
            date: day(r.dueOn),
            when: when(r.daysLeft),
          })
    case 'data_use_checkup':
      return r.daysLeft < 0
        ? t('metaReminders.checkupOverdue', { date: day(r.dueOn) })
        : t('metaReminders.checkupDue', { date: day(r.dueOn), when: when(r.daysLeft) })
    case 'access_revoked':
      return t('metaReminders.accessRevoked')
    case 'token_expiring':
      // the health check marks it expired later: until then it may already be past
      return t(
        new Date(r.expiresAt).getTime() <= Date.now()
          ? 'metaReminders.tokenExpired'
          : 'metaReminders.tokenExpiring',
        { date: formatDate(r.expiresAt, { time: true }) },
      )
  }
}
</script>

<template>
  <SettingsGroup v-if="items.length > 0" :title="$t('metaReminders.title')" data-meta-reminders>
    <template #aside>
      <StatusDot :tone="tone" :label="String(items.length)" />
    </template>
    <div
      v-for="(line, i) in lines"
      :key="i"
      class="flex min-h-row flex-wrap items-center gap-x-4 gap-y-2 border-t border-(--app-border) px-4 py-3 first:border-t-0"
    >
      <p class="min-w-0 flex-1" :class="line.urgent ? 'text-(--app-danger)' : ''">
        {{ line.text }}
      </p>
      <UButton
        v-if="line.onMeta"
        :to="appUrl"
        target="_blank"
        rel="noopener noreferrer"
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-lucide-external-link"
      >
        {{ $t('metaReminders.openOnMeta') }}
        <span class="sr-only">{{ $t('addAccount.newTab') }}</span>
      </UButton>
    </div>
  </SettingsGroup>
</template>
