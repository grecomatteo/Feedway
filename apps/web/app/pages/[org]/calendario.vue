<script setup lang="ts">
/**
 * «Calendario» of the menu (spec §11.4, screen 07): every client the person sees, or the client
 * and profile of the selector (§14.6, `?spazio=`, `&profilo=`). A client or profile the person
 * does not see falls back to «Tutti i clienti», as the rest of the panel (useActiveContext).
 */
definePageMeta({ layout: 'agency' })

const { t } = useI18n()
const route = useRoute()
const { workspace, profile, profiles } = useActiveContext()
useHead({ title: () => t('calendar.title') })

const profileAccountIds = computed(() => profile.value?.accounts.map((a) => a.id) ?? null)
const { status } = useWorkspaces()
// a profile asked for waits for the client's profiles; one that is not there falls back
const ready = computed(
  () =>
    (status.value === 'success' || status.value === 'error') &&
    (route.query['profilo'] === undefined ||
      workspace.value === null ||
      profiles.status.value === 'success' ||
      profiles.status.value === 'error'),
)
</script>

<template>
  <PageShell :title="$t('calendar.title')">
    <!-- drawn by the server with its days (plan 11 Task 7): «oggi» is the agency's day at the
         server's moment, which the browser keeps while it takes over (useCalendar) -->
    <CalendarView
      :workspace="workspace"
      :profile-account-ids="profileAccountIds"
      :profiles="profiles.data.value?.items ?? []"
      :profiles-status="profiles.status.value"
      :ready="ready"
      @retry-profiles="profiles.refresh()"
    />
  </PageShell>
</template>
