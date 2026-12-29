<script setup lang="ts">
import type { Me } from '@app/contracts'

definePageMeta({ layout: 'personal' })

interface Passkey {
  id: string
  name: string | null
  createdAt: string | null
  deviceType: 'singleDevice' | 'multiDevice'
  backedUp: boolean
}
interface SecondFactor {
  required: boolean
  totpEnabled: boolean
  passkeys: Passkey[]
}

const { t } = useI18n()
const { call, failure } = useApi()

useHead({ title: () => t('security.title') })

const { data: me, refresh: refreshMe } = useFetch<Me>('/api/v1/me', {
  key: 'me',
  server: false,
  lazy: true,
})
const {
  data: factors,
  error,
  refresh,
} = useFetch<SecondFactor>('/api/v1/me/second-factor', {
  key: 'second-factor',
  server: false,
  lazy: true,
})
const signedOut = computed(() => error.value?.statusCode === 401)

/** The role requires 2FA and a single passkey is all there is: losing it would lock them out. */
const onlyPasskey = computed(() => {
  const f = factors.value
  return f?.required === true && !f.totpEnabled && f.passkeys.length === 1
})

/** With the role that requires 2FA, the last factor stays: the panel says why. */
const lastFactor = computed(() => {
  const f = factors.value
  if (!f?.required) return false
  return (f.totpEnabled ? 1 : 0) + f.passkeys.length <= 1
})

// ---- confirmation of identity, asked only when the server wants it
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()

// ---- the windows of the rows (screen 24)
const passwordOpen = ref(false)
const passkeysOpen = ref(false)
const totpOpen = ref(false)
const totpOff = ref(false)
watch(passwordOpen, (open) => {
  if (!open) return
  passwordForm.current = ''
  passwordForm.next = ''
  Object.assign(passwordState, { problem: null, field: '' })
})
watch(totpOpen, (open) => {
  if (open) totpOff.value = false
  // secret and codes leave the page with the window
  if (!open) resetTotp()
  totp.problem = null
})
const passkeyNames = computed(() =>
  (factors.value?.passkeys ?? []).map((p) => p.name ?? t('security.passkeys.unnamed')).join(', '),
)

// ---- password
const passwordForm = reactive({ current: '', next: '' })
const passwordState = reactive({
  sending: false,
  problem: null as string | null,
  field: '',
  done: false,
  /** The last success was a first password: the form now changes it. */
  first: false,
})
async function changePassword() {
  Object.assign(passwordState, { sending: true, problem: null, field: '', done: false })
  try {
    await call('POST', '/api/auth/change-password', {
      currentPassword: passwordForm.current,
      newPassword: passwordForm.next,
    })
    passwordForm.current = ''
    passwordForm.next = ''
    Object.assign(passwordState, { done: true, first: false })
    passwordOpen.value = false
  } catch (e) {
    const f = failure(e)
    passwordState.problem = f.message
    passwordState.field = f.code === 'INVALID_PASSWORD' ? 'current' : 'next'
  } finally {
    passwordState.sending = false
  }
}

/** Passkeys only, or no way in yet: the first password needs no current one. */
const firstPassword = computed(() => me.value?.hasPassword === false)
async function setFirstPassword() {
  Object.assign(passwordState, { sending: true, problem: null, field: '', done: false })
  try {
    await withReauth(() => call('POST', '/api/v1/me/password', { password: passwordForm.next }))
    passwordForm.next = ''
    Object.assign(passwordState, { done: true, first: true })
    passwordOpen.value = false
    await refreshMe()
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) {
      passwordState.problem = failure(e).message
      passwordState.field = 'next'
    }
  } finally {
    passwordState.sending = false
  }
}

// ---- authenticator app
const totp = reactive({
  password: '',
  step: 'idle' as 'idle' | 'scan' | 'codes',
  uri: '',
  code: '',
  backupCodes: [] as string[],
  sending: false,
  problem: null as string | null,
})
/** Only the authenticator scheme is ever used as a link. */
const totpLink = computed(() => (totp.uri.startsWith('otpauth://totp/') ? totp.uri : ''))
const totpSecret = computed(() => {
  if (totpLink.value === '') return ''
  try {
    const secret = new URL(totpLink.value).searchParams.get('secret') ?? ''
    return secret.replace(/(.{4})/g, '$1 ').trim()
  } catch {
    return ''
  }
})
/** Secret and codes stay in the page only while they are on screen. */
function resetTotp() {
  Object.assign(totp, { step: 'idle', uri: '', code: '', backupCodes: [], password: '' })
  codesCopied.value = false
}
/** «Copia i codici»: one per line, for a password manager or a note. */
const codesCopied = ref(false)
async function copyCodes() {
  try {
    await navigator.clipboard.writeText(totp.backupCodes.join('\n'))
    codesCopied.value = true
  } catch {
    // no clipboard (an old browser, a denied permission): the codes stay on screen to copy by hand
  }
}
onBeforeUnmount(resetTotp)
async function totpAction(action: () => Promise<void>) {
  totp.sending = true
  totp.problem = null
  try {
    await action()
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) totp.problem = failure(e).message
  } finally {
    totp.sending = false
  }
}
const totpBody = (password = totp.password) => (password === '' ? {} : { password })
const startTotp = () =>
  totpAction(async () => {
    const r = await call<{ totpURI: string; backupCodes: string[] }>(
      'POST',
      '/api/auth/two-factor/enable',
      totpBody(),
    )
    Object.assign(totp, { uri: r.totpURI, backupCodes: r.backupCodes, step: 'scan', code: '' })
  })
function verifyTotp() {
  // an empty or half-written code (a stray Enter, an autofill) never reaches the server
  const code = totp.code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(code)) {
    totp.problem = t('security.totp.codeIncomplete')
    return
  }
  return totpAction(async () => {
    await call('POST', '/api/auth/two-factor/verify-totp', { code })
    Object.assign(totp, { step: 'codes', password: '', uri: '', code: '' })
    await refresh()
  })
}
const disableTotp = () =>
  totpAction(() =>
    withReauth(async (password) => {
      await call('POST', '/api/auth/two-factor/disable', totpBody(password))
      resetTotp()
      await refresh()
      // the window closes and the group says what happened
      totpOpen.value = false
      totpOff.value = true
    }),
  )
const regenerateCodes = () =>
  totpAction(() =>
    withReauth(async (password) => {
      const r = await call<{ backupCodes: string[] }>(
        'POST',
        '/api/auth/two-factor/generate-backup-codes',
        totpBody(password),
      )
      Object.assign(totp, { step: 'codes', backupCodes: r.backupCodes, password: '' })
    }),
  )
</script>

<template>
  <SettingsShell :data-ready="factors ? true : undefined">
    <p v-if="!factors && !error" role="status">
      {{ $t('account.loading') }}
    </p>
    <div v-else-if="error" role="alert" class="space-y-3">
      <p class="flex items-center gap-2 text-(--app-danger)">
        <UIcon name="i-lucide-triangle-alert" aria-hidden="true" />
        {{ signedOut ? $t('account.signedOut') : $t('account.loadError') }}
      </p>
      <UButton v-if="!signedOut" color="neutral" variant="outline" @click="() => refresh()">
        {{ $t('account.retry') }}
      </UButton>
    </div>

    <template v-else-if="factors">
      <!-- a notice is a dot, not a box (review 1/12) -->
      <p v-if="onlyPasskey" class="flex items-start gap-2.5" data-only-passkey>
        <span
          class="mt-[7px] size-2 shrink-0 rounded-full bg-(--app-warning-dot) ring-3 ring-(--app-warning-soft)"
          aria-hidden="true"
        />
        <span>{{ $t('security.onlyPasskey') }}</span>
      </p>

      <SettingsGroup :title="$t('security.groups.access')">
        <template #aside>
          <p role="status" class="text-detail text-(--app-text-muted)">
            <template v-if="passwordState.done">{{
              passwordState.first ? $t('security.password.firstDone') : $t('security.password.done')
            }}</template>
          </p>
        </template>
        <SettingsRow
          :label="$t('security.password.title')"
          :hint="firstPassword ? $t('security.password.none') : null"
          inline
        >
          <UButton color="neutral" variant="outline" size="sm" @click="passwordOpen = true">
            {{ firstPassword ? $t('security.password.set') : $t('security.password.change') }}
          </UButton>
        </SettingsRow>
        <SettingsRow
          :label="$t('security.passkeys.title')"
          :hint="passkeyNames || $t('security.passkeys.empty')"
          inline
        >
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            :aria-label="$t('security.passkeys.manage')"
            @click="passkeysOpen = true"
          >
            {{ $t('security.manage') }}
          </UButton>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup :title="$t('security.groups.secondFactor')">
        <template #aside>
          <p role="status" class="text-detail text-(--app-text-muted)">
            <template v-if="totpOff">{{ $t('security.totp.disabled') }}</template>
          </p>
        </template>
        <SettingsRow
          :label="$t('security.totp.title')"
          :hint="factors.totpEnabled ? null : $t('security.totp.off')"
          inline
        >
          <StatusDot
            v-if="factors.totpEnabled"
            tone="success"
            :label="$t('security.totp.on')"
            class="text-(--app-text) max-md:hidden"
          />
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            :aria-label="
              factors.totpEnabled ? $t('security.totp.manage') : $t('security.totp.turnOnLabel')
            "
            @click="totpOpen = true"
          >
            {{ factors.totpEnabled ? $t('security.manage') : $t('security.totp.turnOn') }}
          </UButton>
        </SettingsRow>
        <SettingsRow
          v-if="factors.totpEnabled"
          :label="$t('security.totp.codesTitle')"
          :hint="$t('security.totp.codesHint')"
          inline
        >
          <UButton color="neutral" variant="outline" size="sm" @click="totpOpen = true">
            {{ $t('security.totp.newCodes') }}
          </UButton>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup :title="$t('security.groups.account')">
        <AccountDeletionPanel row :me="me ?? null" />
      </SettingsGroup>

      <!-- password: the first one, or a new one -->
      <UModal
        v-model:open="passwordOpen"
        :title="firstPassword ? $t('security.password.setSubmit') : $t('security.password.submit')"
        :description="$t('security.password.nextHelp')"
        :close="false"
        :ui="DIALOG_UI"
      >
        <template #body>
          <form
            id="password-form"
            class="grid gap-4"
            novalidate
            @submit.prevent="firstPassword ? setFirstPassword() : changePassword()"
          >
            <p v-if="me" class="text-detail text-(--app-text-muted)">
              <template v-if="firstPassword">{{ $t('security.password.firstExplain') }} </template>
              {{
                me.emailNotices ? $t('security.password.notice') : $t('security.password.noticeOff')
              }}
            </p>
            <UFormField
              v-if="!firstPassword"
              :label="$t('security.password.current')"
              name="current-password"
              required
              :error="
                passwordState.field === 'current' ? (passwordState.problem ?? undefined) : undefined
              "
            >
              <UInput
                v-model="passwordForm.current"
                type="password"
                autocomplete="current-password"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="$t('security.password.next')"
              :help="$t('security.password.nextHelp')"
              name="new-password"
              required
              :error="
                passwordState.field === 'next' ? (passwordState.problem ?? undefined) : undefined
              "
            >
              <UInput
                v-model="passwordForm.next"
                type="password"
                autocomplete="new-password"
                class="w-full"
              />
            </UFormField>
            <!-- the same meter as the activation and the reset -->
            <PasswordStrength :password="passwordForm.next" />
          </form>
        </template>
        <template #footer>
          <UButton
            class="max-md:flex-1 max-md:justify-center"
            color="neutral"
            variant="outline"
            @click="passwordOpen = false"
          >
            {{ $t('security.cancel') }}
          </UButton>
          <UButton
            type="submit"
            form="password-form"
            class="max-md:flex-1 max-md:justify-center"
            :loading="passwordState.sending"
          >
            {{ firstPassword ? $t('security.password.setSubmit') : $t('security.password.submit') }}
          </UButton>
        </template>
      </UModal>

      <!-- passkeys: the list, rename, remove, add -->
      <UModal
        v-model:open="passkeysOpen"
        :title="$t('security.passkeys.title')"
        :description="$t('security.passkeys.explain')"
        :close="false"
        :ui="DIALOG_UI"
      >
        <template #body>
          <PasskeyList
            bare
            :passkeys="factors.passkeys"
            :last-factor="lastFactor"
            :with-reauth="withReauth"
            @changed="() => refresh()"
          />
        </template>
        <template #footer>
          <UButton
            class="max-md:flex-1 max-md:justify-center"
            color="neutral"
            variant="outline"
            @click="passkeysOpen = false"
          >
            {{ $t('accountDeletion.close') }}
          </UButton>
        </template>
      </UModal>

      <!-- the authenticator app: turn it on, new codes, turn it off -->
      <UModal
        v-model:open="totpOpen"
        :title="$t('security.totp.title')"
        :description="$t('security.totp.explain')"
        :close="false"
        :ui="DIALOG_UI"
      >
        <template #body>
          <div class="grid gap-4" data-totp>
            <p class="text-detail text-(--app-text-muted)">{{ $t('security.totp.explain') }}</p>

            <div v-if="totp.step === 'scan'" class="space-y-4">
              <p>{{ $t('security.totp.scan') }}</p>
              <TotpQrCode :link="totpLink" />
              <p class="font-mono text-lg break-all" :aria-label="$t('security.totp.secretLabel')">
                {{ totpSecret }}
              </p>
              <UButton v-if="totpLink" :to="totpLink" external color="neutral" variant="outline">
                {{ $t('security.totp.openApp') }}
              </UButton>
              <form id="totp-verify" class="space-y-4" novalidate @submit.prevent="verifyTotp">
                <UFormField
                  :label="$t('security.totp.code')"
                  name="totp-code"
                  required
                  :error="totp.problem ?? undefined"
                >
                  <UInput
                    v-model="totp.code"
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    class="w-full"
                  />
                </UFormField>
              </form>
            </div>

            <div v-else-if="totp.step === 'codes'" class="space-y-3" role="status">
              <p class="font-semibold">{{ $t('security.totp.codesTitle') }}</p>
              <p>{{ $t('security.totp.codesExplain') }}</p>
              <ul
                class="grid grid-cols-2 gap-2 font-mono"
                :aria-label="$t('security.totp.codesTitle')"
              >
                <li v-for="code in totp.backupCodes" :key="code">{{ code }}</li>
              </ul>
              <UButton
                color="neutral"
                variant="outline"
                :icon="codesCopied ? 'i-lucide-check' : 'i-lucide-copy'"
                @click="copyCodes"
              >
                {{ codesCopied ? $t('security.totp.codesCopied') : $t('security.totp.copyCodes') }}
              </UButton>
            </div>

            <form
              v-else
              id="totp-start"
              class="space-y-4"
              novalidate
              @submit.prevent="factors.totpEnabled || startTotp()"
            >
              <!-- with passkeys only there is no password to confirm -->
              <p
                v-if="me?.hasPassword === false && totp.problem"
                role="alert"
                class="text-(--app-danger)"
              >
                {{ totp.problem }}
              </p>
              <UFormField
                v-else-if="me?.hasPassword !== false"
                :label="$t('security.password.current')"
                :help="$t('security.totp.passwordHelp')"
                name="totp-password"
                :error="totp.problem ?? undefined"
              >
                <UInput
                  v-model="totp.password"
                  type="password"
                  autocomplete="current-password"
                  class="w-full"
                />
              </UFormField>
              <div v-if="factors.totpEnabled" class="flex flex-wrap gap-2">
                <UButton
                  color="neutral"
                  variant="outline"
                  :loading="totp.sending"
                  @click="regenerateCodes"
                >
                  {{ $t('security.totp.regenerate') }}
                </UButton>
                <UButton
                  color="error"
                  variant="outline"
                  :disabled="lastFactor"
                  :aria-describedby="lastFactor ? 'last-factor-totp' : undefined"
                  @click="disableTotp"
                >
                  {{ $t('security.totp.disable') }}
                </UButton>
              </div>
              <p
                v-if="factors.totpEnabled && lastFactor"
                id="last-factor-totp"
                class="text-detail text-(--app-text-muted)"
              >
                {{ $t('security.lastFactor') }}
              </p>
            </form>
          </div>
        </template>
        <!-- one row of actions for each step, at the bottom: never «Annulla» and «Chiudi» together -->
        <template #footer>
          <template v-if="totp.step === 'scan'">
            <UButton
              class="max-md:flex-1 max-md:justify-center"
              color="neutral"
              variant="outline"
              @click="totpOpen = false"
            >
              {{ $t('security.cancel') }}
            </UButton>
            <UButton
              type="submit"
              form="totp-verify"
              class="max-md:flex-1 max-md:justify-center"
              :loading="totp.sending"
            >
              {{ $t('security.totp.verify') }}
            </UButton>
          </template>
          <UButton
            v-else-if="totp.step === 'codes'"
            class="max-md:flex-1 max-md:justify-center"
            @click="totpOpen = false"
          >
            {{ $t('security.totp.codesSaved') }}
          </UButton>
          <template v-else-if="!factors.totpEnabled">
            <UButton
              class="max-md:flex-1 max-md:justify-center"
              color="neutral"
              variant="outline"
              @click="totpOpen = false"
            >
              {{ $t('security.cancel') }}
            </UButton>
            <UButton
              type="submit"
              form="totp-start"
              class="max-md:flex-1 max-md:justify-center"
              :loading="totp.sending"
            >
              {{ $t('security.totp.enable') }}
            </UButton>
          </template>
          <UButton
            v-else
            class="max-md:flex-1 max-md:justify-center"
            color="neutral"
            variant="outline"
            @click="totpOpen = false"
          >
            {{ $t('accountDeletion.close') }}
          </UButton>
        </template>
      </UModal>

      <ReauthDialog
        v-model:open="reauthOpen"
        :passkeys="factors.passkeys.length"
        @done="reauthDone"
      />
    </template>
  </SettingsShell>
</template>
