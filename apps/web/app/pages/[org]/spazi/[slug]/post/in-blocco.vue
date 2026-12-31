<script setup lang="ts">
import { BULK_TABLE_MAX_ROWS } from '~/utils/bulk-table'

/**
 * «In blocco» (spec §11.6, plan 09 Task 10, P5): up to 50 files become a month of posts on one
 * page. A page of its own like the editor (no side bar, its row at the top), so «Programma» is
 * the one orange button. From the client's calendar and from «Nuovo post»; for who can schedule.
 */
definePageMeta({ layout: 'agency', editor: true })

const route = useRoute()
const org = useOrganization()
const { t } = useI18n()
const { client, profiles } = useClientPage()
const clientPath = computed(() => `/spazi/${encodeURIComponent(String(route.params['slug']))}`)
const back = computed(() => org.to(`${clientPath.value}/calendario`))
useHead({ title: () => t('bulk.pageTitle', { name: client.value?.name ?? '' }) })

const mayPublish = computed(() =>
  ['owner', 'admin', 'manager', 'publisher'].includes(client.value?.myRole ?? ''),
)
</script>

<template>
  <ClientOnly>
    <BulkPage
      v-if="client && mayPublish && !client.archivedAt"
      :key="client.id"
      :client="client"
      :profiles="profiles.data.value?.items ?? []"
      :profiles-failed="profiles.status.value === 'error'"
      :client-path="clientPath"
      :back="back"
      :max="BULK_TABLE_MAX_ROWS"
      @retry-profiles="profiles.refresh()"
    />
    <div v-else-if="client" class="mx-auto max-w-[42.5rem] px-gutter pt-page-top">
      <PageMissing
        :title="$t('bulk.title')"
        :text="$t('bulk.notAllowed')"
        :detail="$t('bulk.notAllowedText')"
        :to="back"
        :action="$t('bulk.toCalendar')"
      />
    </div>
    <div v-else class="px-gutter pt-page-top"><ListSkeleton /></div>
    <template #fallback>
      <div class="px-gutter pt-page-top"><ListSkeleton /></div>
    </template>
  </ClientOnly>
</template>
