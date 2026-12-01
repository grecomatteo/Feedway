<script setup lang="ts">
import type { Me } from '@app/contracts'

/**
 * Impostazioni → Notifiche (review 1/12, n. 10): the person's notifications on a tab of their
 * own, out of «Profilo e preferenze». The email of a post that does not go out is a line, not a
 * switch: it reaches who scheduled the post anyway (D-74), so it shows only to who is in an agency.
 */
definePageMeta({ layout: 'personal' })

const { t } = useI18n()
useHead({ title: () => t('account.tabs.notifications') })

const { data: me } = useFetch<Me>('/api/v1/me', { key: 'me', server: false, lazy: true })
</script>

<template>
  <SettingsShell :data-ready="me ? true : undefined">
    <NotificationPreferences :always-email="(me?.organizations.length ?? 0) > 0" />
  </SettingsShell>
</template>
