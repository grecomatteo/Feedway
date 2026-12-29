<script setup lang="ts">
/**
 * «Elimina il mio account» (spec §15.7): the person types their email, then confirms with the
 * password or a passkey. An Owner passes the agency to an Admin first (the server says so too).
 */
import type { Me } from '@app/contracts'

const props = defineProps<{ me: Me | null }>()

const { call, failure } = useApi()
const session = useSession()

const confirming = ref(false)
const typed = ref('')
const sending = ref(false)
const problem = ref<string | null>(null)

const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()
const { data: factors } = useFetch<{ passkeys: unknown[] }>('/api/v1/me/second-factor', {
  key: 'second-factor',
  server: false,
  lazy: true,
})

const { t } = useI18n()

/** Why the account cannot go from here: an agency without its Owner, or the platform's admin. */
const blocked = computed(() => {
  const owned = props.me?.organizations.find((o) => o.role === 'owner')
  if (owned) return t('accountDeletion.owner', { agency: owned.name })
  if (props.me?.platformRole === 'admin') return t('accountDeletion.platformAdmin')
  return null
})
/** The line under «Elimina il mio account» in Sicurezza (screen 24). */
const hint = computed(() => {
  if (props.me?.organizations.some((o) => o.role === 'owner'))
    return t('accountDeletion.ownerShort')
  if (props.me?.platformRole === 'admin') return t('accountDeletion.platformAdminShort')
  return t('accountDeletion.short')
})
const matches = computed(
  () =>
    props.me !== null && typed.value.trim().toLowerCase() === props.me.email.trim().toLowerCase(),
)

watch(confirming, (value) => {
  if (value) {
    typed.value = ''
    problem.value = null
  }
})

async function remove() {
  sending.value = true
  problem.value = null
  try {
    await withReauth(async () => {
      await call('DELETE', '/api/v1/me')
    })
    confirming.value = false
    session.forget()
    await navigateTo('/account-eliminato')
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) problem.value = failure(e).message
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <!-- a row of Sicurezza (screen 24): the explanation and the confirmation in one window -->
  <SettingsRow :label="$t('accountDeletion.rowLabel')" :hint="hint" inline>
    <UButton
      color="error"
      variant="outline"
      size="sm"
      :disabled="me === null"
      @click="confirming = true"
    >
      {{ $t('accountDeletion.rowButton') }}
    </UButton>
    <UModal
      v-model:open="confirming"
      :title="$t('accountDeletion.heading')"
      :description="$t('accountDeletion.confirmExplain')"
    >
      <template #body>
        <form id="delete-account" class="grid gap-3" novalidate @submit.prevent="remove">
          <p>{{ $t('accountDeletion.now') }}</p>
          <p>{{ $t('accountDeletion.stays') }}</p>
          <WarningNote v-if="blocked" :text="blocked" data-deletion-blocked />
          <WarningNote v-else :text="$t('accountDeletion.final')" />
          <UFormField
            v-if="!blocked"
            :label="$t('accountDeletion.typeEmail', { email: me?.email ?? '' })"
            name="confirm-email"
            :error="problem ?? undefined"
          >
            <UInput
              v-model="typed"
              type="email"
              autocomplete="off"
              spellcheck="false"
              class="w-full"
            />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <UButton
          color="neutral"
          :variant="blocked ? 'outline' : 'ghost'"
          @click="confirming = false"
        >
          {{ blocked ? $t('accountDeletion.close') : $t('security.cancel') }}
        </UButton>
        <UButton
          v-if="!blocked"
          type="submit"
          form="delete-account"
          color="error"
          :loading="sending"
          :disabled="!matches"
        >
          {{ $t('accountDeletion.confirm') }}
        </UButton>
      </template>
    </UModal>
    <ReauthDialog
      v-model:open="reauthOpen"
      :passkeys="factors?.passkeys.length ?? 0"
      @done="reauthDone"
    />
  </SettingsRow>
</template>
