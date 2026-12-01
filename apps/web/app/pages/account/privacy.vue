<script setup lang="ts">
import type { Me, PrivacyNotice } from '@app/contracts'

definePageMeta({ layout: 'personal' })

/**
 * «Privacy» of the settings: the person's data to download and, inside an agency, the agency's
 * notice (it used to be a page of its own, `/<agenzia>/privacy`, which now leads here). The notice
 * is read once: a row with «Leggi» opens it in a window (review 1/12, n. 11), and `#informativa`
 * (the link of Generali, old bookmarks) opens it straight away. Deleting the account lives in
 * Sicurezza (screen 24).
 */
const { t } = useI18n()
const org = useOrganization()
const route = useRoute()

useHead({ title: () => t('dataExport.title') })

const { data: me, error } = useFetch<Me>('/api/v1/me', { key: 'me', server: false, lazy: true })
const signedOut = computed(() => error.value?.statusCode === 401)
const {
  data: notice,
  status: noticeStatus,
  error: noticeError,
  refresh: refreshNotice,
} = useFetch<PrivacyNotice>(() => org.api('/privacy'), {
  key: () => `privacy-${org.slug.value}`,
  server: false,
  lazy: true,
  immediate: org.active.value,
})
const agencyNotice = computed(() =>
  t('privacyNotice.ofAgency', { agency: org.organization.value?.name ?? '' }),
)
const reading = ref(false)
watch(
  [notice, () => route.hash],
  ([value, hash]) => {
    if (value && hash === '#informativa') reading.value = true
  },
  { immediate: true },
)
</script>

<template>
  <SettingsShell>
    <p v-if="signedOut" role="alert" class="flex items-center gap-2 text-(--app-danger)">
      <UIcon name="i-lucide-triangle-alert" aria-hidden="true" />
      {{ $t('account.signedOut') }}
    </p>
    <template v-else>
      <DataExportPanel :me="me ?? null" />
      <SettingsGroup
        v-if="org.active.value"
        id="informativa"
        :title="$t('privacyNotice.group')"
        data-agency-notice
      >
        <SettingsRow v-if="notice" :label="agencyNotice" inline>
          <UButton color="neutral" variant="outline" size="sm" @click="reading = true">
            {{ $t('privacyNotice.read') }}
          </UButton>
        </SettingsRow>
        <p
          v-else-if="noticeStatus === 'pending' || noticeStatus === 'idle'"
          role="status"
          class="px-4 py-3"
        >
          {{ $t('account.loading') }}
        </p>
        <LoadFailed
          v-else-if="noticeError"
          :text="$t('privacyNotice.loadError')"
          @retry="refreshNotice()"
        />
      </SettingsGroup>
      <UModal
        v-if="notice"
        v-model:open="reading"
        :title="agencyNotice"
        :description="agencyNotice"
        :ui="{
          ...DIALOG_UI,
          content: `${DIALOG_UI.content} sm:w-[640px]`,
        }"
      >
        <template #body>
          <!-- the notice scrolls inside the dialog: the region takes the focus for the keys -->
          <div
            tabindex="0"
            role="region"
            :aria-label="agencyNotice"
            class="max-h-[60dvh] overflow-y-auto rounded-control focus-visible:outline-2 focus-visible:outline-(--app-focus)"
          >
            <PrivacyNoticeView :notice="notice" compact class="max-w-prose" />
          </div>
        </template>
        <template #footer>
          <UButton
            class="max-md:flex-1 max-md:justify-center"
            color="neutral"
            variant="outline"
            @click="reading = false"
          >
            {{ $t('accountDeletion.close') }}
          </UButton>
        </template>
      </UModal>
    </template>
  </SettingsShell>
</template>
