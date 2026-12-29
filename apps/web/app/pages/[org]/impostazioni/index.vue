<script setup lang="ts">
definePageMeta({ layout: 'agency' })

interface Settings {
  id: string
  name: string
  slug: string
  require2fa: 'admins' | 'all' | null
  platformRequire2fa: 'admins' | 'all'
  privacy: { controllerName: string; contactEmail: string; extraText?: string } | null
  storage: { usedBytes: number; limitBytes: number | null }
  /** IANA: the zone of the new posts (D-58), Rome while never chosen */
  timezone: string
  /** a folder in the client's library for every post that goes out (prova 0.19.0, 2.3b) */
  postFolders: boolean
}

const org = useOrganization()
const { t } = useI18n()
const { call, failure } = useApi()
const { open: reauthOpen, withReauth, done: reauthDone } = useReauth()

useHead({ title: () => t('orgSettings.tabs.general') })
if (!org.may.value.viewSettings) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

const { data, status, error, refresh } = useFetch<Settings>(() => org.api('/settings'), {
  key: () => `settings-${org.slug.value}`,
  server: false,
  lazy: true,
})
const form = reactive({
  name: '',
  require2fa: 'admins' as 'admins' | 'all',
  timezone: 'Europe/Rome',
  controllerName: '',
  contactEmail: '',
  extraText: '',
})
/** «Una cartella per ogni post», apart from `data`: switching it never resets the forms. */
const postFoldersOn = ref(false)
/** The group just saved: the answer refreshes only its fields, the other keeps what is written. */
let savedGroup: Group | null = null
watch(
  data,
  (s) => {
    if (!s) return
    postFoldersOn.value = s.postFolders
    if (savedGroup !== 'privacy') {
      form.name = s.name
      form.require2fa = s.require2fa ?? s.platformRequire2fa
      form.timezone = s.timezone
    }
    if (savedGroup !== 'agency') {
      form.controllerName = s.privacy?.controllerName ?? ''
      form.contactEmail = s.privacy?.contactEmail ?? ''
      form.extraText = s.privacy?.extraText ?? ''
    }
    savedGroup = null
  },
  { immediate: true },
)
// every zone of the browser, with its long name: «Europe/Rome · ora standard dell'Europa centrale»
const zoneItems = computed(() =>
  Intl.supportedValuesOf('timeZone').map((zone) => ({
    value: zone,
    label: `${zone.replaceAll('_', ' ')} · ${zoneName(zone)}`,
  })),
)
function zoneName(zone: string) {
  const part = new Intl.DateTimeFormat('it-IT', { timeZone: zone, timeZoneName: 'long' })
    .formatToParts(new Date())
    .find((p) => p.type === 'timeZoneName')
  return part?.value ?? zone
}
const policyItems = computed(() => [
  {
    value: 'admins',
    label: t('orgSettings.policy.admins'),
    disabled: data.value?.platformRequire2fa === 'all',
  },
  { value: 'all', label: t('orgSettings.policy.all') },
])
/**
 * Every group ends with its own «Salva» and saves only itself (review 1/12, n. 30): the agency's
 * name, zone and second step, or the controller data of the notice. A field the person is still
 * writing in the other group stays as it is.
 */
const formState = () =>
  reactive({ sending: false, problem: null as string | null, field: '', done: false })
const states = { agency: formState(), privacy: formState() }
type Group = keyof typeof states
const AGENCY_FIELDS = ['name', 'timezone', 'require2fa']
const PRIVACY_FIELDS = ['privacy.controllerName', 'privacy.contactEmail', 'privacy.extraText']

function agencyBody() {
  return {
    name: form.name,
    require2fa: form.require2fa,
    ...(form.timezone === data.value?.timezone ? {} : { timezone: form.timezone }),
  }
}
function privacyBody() {
  // the controller data go as a whole: anything written is checked by the server; all three
  // emptied remove what was stored
  const written = [form.controllerName, form.contactEmail, form.extraText].some(
    (v) => v.trim() !== '',
  )
  if (written)
    return {
      privacy: {
        controllerName: form.controllerName,
        contactEmail: form.contactEmail,
        extraText: form.extraText,
      },
    }
  return data.value?.privacy ? { privacy: null } : {}
}

async function save(group: Group) {
  const state = states[group]
  Object.assign(state, { sending: true, problem: null, field: '', done: false })
  // the other group's last outcome is no longer news
  Object.assign(states[group === 'agency' ? 'privacy' : 'agency'], { done: false })
  try {
    await withReauth(async () => {
      const saved = await call<Settings>(
        'PATCH',
        org.api('/settings'),
        group === 'agency' ? agencyBody() : privacyBody(),
      )
      savedGroup = group
      data.value = saved
    })
    state.done = true
    // the agency's name is in the menu
    if (group === 'agency') await useSession().load()
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) {
      const f = failure(e)
      state.problem = f.message
      state.field = f.field ?? ''
    }
  } finally {
    state.sending = false
  }
}
/**
 * What the person changed in each group, against what is stored: «Salva» waits for a change, so
 * the page never shows three buttons ready to do nothing (controllo generale 12/2026).
 */
const dirty = computed<Record<Group, boolean>>(() => {
  const s = data.value
  if (!s) return { agency: false, privacy: false }
  return {
    agency:
      form.name !== s.name ||
      form.timezone !== s.timezone ||
      form.require2fa !== (s.require2fa ?? s.platformRequire2fa),
    privacy:
      form.controllerName !== (s.privacy?.controllerName ?? '') ||
      form.contactEmail !== (s.privacy?.contactEmail ?? '') ||
      form.extraText !== (s.privacy?.extraText ?? ''),
  }
})
const fieldError = (group: Group, name: string) =>
  states[group].field === name ? (states[group].problem ?? undefined) : undefined
const groupError = (group: Group) => {
  const state = states[group]
  const fields = group === 'agency' ? AGENCY_FIELDS : PRIVACY_FIELDS
  return state.problem && !fields.includes(state.field) ? state.problem : null
}
/**
 * «Una cartella per ogni post» saves as soon as it is switched, as the other switches of the
 * panel; a reauth cancelled or a refusal puts it back as it was.
 */
const postFolders = reactive({ sending: false, problem: null as string | null })
async function savePostFolders(on: boolean) {
  const before = postFoldersOn.value
  postFoldersOn.value = on
  Object.assign(postFolders, { sending: true, problem: null })
  try {
    await withReauth(async () => {
      const saved = await call<Settings>('PATCH', org.api('/settings'), { postFolders: on })
      // only the switch: `data` is left alone, so a field being written above keeps its text
      postFoldersOn.value = saved.postFolders
    })
  } catch (e) {
    postFoldersOn.value = before
    if (!(e instanceof ReauthCancelled)) postFolders.problem = failure(e).message
  } finally {
    postFolders.sending = false
  }
}
const passkeys = computed(() => org.me.value?.secondFactor.passkeys ?? 0)
</script>

<template>
  <SettingsShell>
    <p v-if="!org.may.value.editSettings" class="text-(--app-text-muted)">
      {{ $t('orgSettings.ownerOnly') }}
    </p>
    <p v-if="status === 'pending' || status === 'idle'" role="status">
      {{ $t('account.loading') }}
    </p>
    <div v-else-if="error" role="alert" class="space-y-3">
      <p class="text-(--app-danger)">{{ $t('account.loadError') }}</p>
      <UButton color="neutral" variant="outline" @click="() => refresh()">
        {{ $t('account.retry') }}
      </UButton>
    </div>
    <template v-else-if="data">
      <form
        class="grid gap-3"
        novalidate
        data-settings-form="agency"
        @submit.prevent="save('agency')"
      >
        <SettingsGroup :title="$t('orgSettings.group')">
          <SettingsRow :label="$t('orgSettings.name')" for="org-name">
            <UFormField
              name="name"
              class="w-full max-w-[360px]"
              :error="fieldError('agency', 'name')"
            >
              <UInput
                id="org-name"
                v-model="form.name"
                class="w-full"
                :disabled="!org.may.value.editSettings"
                :ui="{ base: 'bg-(--app-surface)' }"
              />
            </UFormField>
          </SettingsRow>
          <SettingsRow :label="$t('orgSettings.timezone')" for="org-timezone">
            <UFormField
              name="timezone"
              class="w-full max-w-[360px]"
              :help="$t('orgSettings.timezoneHelp')"
              :error="fieldError('agency', 'timezone')"
            >
              <USelectMenu
                id="org-timezone"
                v-model="form.timezone"
                :items="zoneItems"
                value-key="value"
                class="w-full"
                :disabled="!org.may.value.editSettings"
                :ui="{ base: 'bg-(--app-surface)' }"
                :search-input="{ placeholder: $t('account.preferences.searchZone') }"
              />
            </UFormField>
          </SettingsRow>
          <SettingsRow
            :label="$t('orgSettings.require2fa')"
            :hint="$t('orgSettings.require2faHint')"
          >
            <UFormField
              name="require2fa"
              :help="data.platformRequire2fa === 'all' ? $t('orgSettings.platformAll') : undefined"
            >
              <URadioGroup
                v-model="form.require2fa"
                :items="policyItems"
                :disabled="!org.may.value.editSettings"
                :aria-label="$t('orgSettings.require2faLabel')"
                orientation="horizontal"
                :ui="{ item: 'min-h-11 items-center' }"
              />
            </UFormField>
          </SettingsRow>
        </SettingsGroup>
        <p v-if="groupError('agency')" role="alert" class="text-(--app-danger)">
          {{ groupError('agency') }}
        </p>
        <div v-if="org.may.value.editSettings" class="flex flex-wrap items-center gap-3">
          <UButton
            type="submit"
            color="neutral"
            variant="outline"
            :loading="states.agency.sending"
            :disabled="!dirty.agency"
            >{{ $t('account.save') }}</UButton
          >
          <p v-if="states.agency.done" role="status" class="text-(--app-success)">
            {{ $t('account.saved') }}
          </p>
        </div>
      </form>

      <form
        class="grid gap-3"
        novalidate
        data-settings-form="privacy"
        @submit.prevent="save('privacy')"
      >
        <SettingsGroup :title="$t('orgSettings.privacy.title')">
          <template #aside>
            <!-- what is missing is said once, quietly, where the group starts (D-99) -->
            <StatusDot
              v-if="!data.privacy && org.may.value.editSettings"
              tone="warning"
              :label="$t('orgSettings.privacy.missing')"
            />
            <NuxtLink
              :to="{ path: '/account/privacy', hash: '#informativa' }"
              class="text-detail font-medium underline underline-offset-3"
              >{{ $t('orgSettings.privacy.see') }}</NuxtLink
            >
          </template>
          <SettingsRow
            :label="$t('orgSettings.privacy.controllerName')"
            :hint="$t('orgSettings.privacy.help')"
            for="org-controller"
          >
            <UFormField
              name="privacy.controllerName"
              class="w-full max-w-[360px]"
              :error="fieldError('privacy', 'privacy.controllerName')"
            >
              <UInput
                id="org-controller"
                v-model="form.controllerName"
                class="w-full"
                :disabled="!org.may.value.editSettings"
                :ui="{ base: 'bg-(--app-surface)' }"
              />
            </UFormField>
          </SettingsRow>
          <SettingsRow :label="$t('orgSettings.privacy.contactEmail')" for="org-contact">
            <UFormField
              name="privacy.contactEmail"
              class="w-full max-w-[360px]"
              :error="fieldError('privacy', 'privacy.contactEmail')"
            >
              <UInput
                id="org-contact"
                v-model="form.contactEmail"
                type="email"
                class="w-full"
                :disabled="!org.may.value.editSettings"
                :ui="{ base: 'bg-(--app-surface)' }"
              />
            </UFormField>
          </SettingsRow>
          <SettingsRow :label="$t('orgSettings.privacy.extraText')" for="org-extra">
            <UFormField
              name="privacy.extraText"
              class="w-full"
              :help="$t('orgSettings.privacy.extraTextHelp')"
              :error="fieldError('privacy', 'privacy.extraText')"
            >
              <UTextarea
                autocomplete="off"
                id="org-extra"
                v-model="form.extraText"
                class="w-full"
                :rows="3"
                autoresize
                :disabled="!org.may.value.editSettings"
                :ui="{ base: 'bg-(--app-surface)' }"
              />
            </UFormField>
          </SettingsRow>
        </SettingsGroup>

        <p v-if="groupError('privacy')" role="alert" class="text-(--app-danger)">
          {{ groupError('privacy') }}
        </p>
        <div v-if="org.may.value.editSettings" class="flex flex-wrap items-center gap-3">
          <UButton
            type="submit"
            color="neutral"
            variant="outline"
            :loading="states.privacy.sending"
            :disabled="!dirty.privacy"
            >{{ $t('account.save') }}</UButton
          >
          <p v-if="states.privacy.done" role="status" class="text-(--app-success)">
            {{ $t('account.saved') }}
          </p>
        </div>
      </form>
    </template>
    <!-- the logo, the colour and the footer of what goes out (plan 10 Task 3) -->
    <AgencyBrand v-if="data" :guard="withReauth" />
    <SettingsGroup v-if="data" :title="$t('orgSettings.library.title')">
      <SettingsRow
        inline
        :label="$t('orgSettings.library.postFolders')"
        :hint="$t('orgSettings.library.postFoldersHint')"
        hint-id="org-post-folders-hint"
      >
        <USwitch
          :model-value="postFoldersOn"
          :disabled="!org.may.value.editSettings || postFolders.sending"
          :loading="postFolders.sending"
          :aria-label="$t('orgSettings.library.postFolders')"
          aria-describedby="org-post-folders-hint"
          data-post-folders
          @update:model-value="savePostFolders"
        />
      </SettingsRow>
    </SettingsGroup>
    <p v-if="postFolders.problem" role="alert" class="text-(--app-danger)">
      {{ postFolders.problem }}
    </p>
    <SettingsGroup v-if="data" :title="$t('orgSettings.storage.title')">
      <SettingsRow
        :label="
          data.storage.limitBytes === null
            ? $t('orgSettings.storage.used', { used: formatBytes(data.storage.usedBytes) })
            : $t('orgSettings.storage.usedOf', {
                used: formatBytes(data.storage.usedBytes),
                limit: formatBytes(data.storage.limitBytes),
              })
        "
        :hint="$t('orgSettings.storage.text')"
      >
        <UProgress
          v-if="data.storage.limitBytes"
          :model-value="Math.min(100, (data.storage.usedBytes / data.storage.limitBytes) * 100)"
          :aria-label="$t('orgSettings.storage.title')"
          size="sm"
          class="max-w-[360px]"
        />
        <p v-else class="text-detail text-(--app-text-muted)">
          {{ $t('orgSettings.storage.noLimit') }}
        </p>
      </SettingsRow>
    </SettingsGroup>
    <ReauthDialog v-model:open="reauthOpen" :passkeys="passkeys" @done="reauthDone" />
  </SettingsShell>
</template>
