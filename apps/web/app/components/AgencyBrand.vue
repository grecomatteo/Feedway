<script setup lang="ts">
import type { Branding } from '@app/contracts'
import {
  BRAND_MIN_CONTRAST,
  BRAND_ON_COLORS,
  BRAND_PALETTE,
  DEFAULT_BRAND_COLOR,
} from '@app/domain'
import { contrastRatio } from '@app/ui'

/**
 * «Brand» in the agency's settings (plan 10 Task 3): the logo, the colour of what goes out (the
 * client's link, the print, the agency's emails) and the footer of the emails, with a preview
 * of a link's head and of an email beside them. Never the panel's colours (P7). The Owner
 * changes it, with a reauth; the Admin sees it.
 */
const props = defineProps<{
  /** The page's reauth, so one confirmation covers the logo and the colour */
  guard: WithReauth
}>()

const org = useOrganization()
const formId = useId()
const { t } = useI18n()
const { call, failure } = useApi()

const canEdit = computed(() => org.may.value.editSettings)
const { data, status, error, refresh } = useFetch<Branding>(() => org.api('/branding'), {
  key: () => `branding-${org.slug.value}`,
  server: false,
  lazy: true,
})

const form = reactive({ color: '', custom: '', footer: '' })
watch(
  data,
  (b) => {
    if (!b) return
    form.color = b.color
    form.custom = BRAND_PALETTE.some((c) => c.hex === b.color) ? '' : b.color.toUpperCase()
    form.footer = b.emailFooter ?? ''
  },
  { immediate: true },
)

/** `#rrggbb` from what is typed, or null while it is not a colour yet. */
function hexOf(raw: string): string | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(raw.trim())
  return m?.[1] ? `#${m[1].toLowerCase()}` : null
}
const customHex = computed(() => (form.custom.trim() === '' ? null : hexOf(form.custom)))
function typed() {
  if (customHex.value) form.color = customHex.value
}
function picked(hex: string) {
  form.color = hex
  form.custom = ''
}

/** The text on the colour as the server will choose it; null: neither reads (refused). */
const onColor = computed(() => {
  const light = contrastRatio(form.color, BRAND_ON_COLORS.light)
  const dark = contrastRatio(form.color, BRAND_ON_COLORS.dark)
  if (Math.max(light, dark) < BRAND_MIN_CONTRAST) return null
  return light >= dark ? BRAND_ON_COLORS.light : BRAND_ON_COLORS.dark
})
const customProblem = computed(() => {
  if (form.custom.trim() === '') return undefined
  if (!customHex.value) return t('brand.notAColor')
  return onColor.value ? undefined : t('brand.lowContrast')
})

const state = reactive({ sending: false, problem: null as string | null, done: false })
/** «Salva» waits for a change, as the other groups of Generali. */
const dirty = computed(
  () =>
    data.value !== null &&
    data.value !== undefined &&
    (form.color !== data.value.color ||
      form.footer !== (data.value.emailFooter ?? '') ||
      // a colour still being typed (even a wrong one: «Salva» then says why)
      (form.custom.trim() !== '' && customHex.value !== data.value.color)),
)
async function save() {
  // a colour the server would refuse is said where it is typed, not sent
  if (customProblem.value) return
  Object.assign(state, { sending: true, problem: null, done: false })
  try {
    await props.guard(async () => {
      data.value = await call<Branding>('PATCH', org.api('/branding'), {
        // Feedway's orange is saved as «not chosen», so a later change of the orange follows
        primaryColor:
          form.color === DEFAULT_BRAND_COLOR
            ? null
            : form.color === data.value?.color
              ? data.value.primaryColor
              : form.color,
        emailFooter: form.footer,
      })
    })
    state.done = true
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) state.problem = failure(e).message
  } finally {
    state.sending = false
  }
}

// ---- the logo: in the sidebar of every member, so the session is read again
const logoRoutes = computed(() => ({
  upload: org.api('/logo'),
  save: org.api('/logo/confirm'),
  remove: org.api('/logo'),
}))
async function logoSaved() {
  await useSession().load()
}
const agencyName = computed(() => org.organization.value?.name ?? '')
const smallLogo = computed(() => org.organization.value?.logoUrl?.replace('/256?', '/64?') ?? null)
const footerLines = computed(() => form.footer.trim())
</script>

<template>
  <SettingsGroup :title="$t('brand.title')">
    <template #aside>
      <p class="w-full text-detail text-(--app-text-muted) sm:w-auto">{{ $t('brand.where') }}</p>
    </template>
    <SettingsRow v-if="canEdit && org.organization.value" :label="$t('logo.label')" inline>
      <AvatarUploader
        compact
        :name="org.organization.value.name"
        :current="org.organization.value.logoUrl"
        shape="square"
        texts="logo"
        :routes="logoRoutes"
        :guard="guard"
        @saved="logoSaved"
      />
    </SettingsRow>
    <SettingsRow v-else-if="org.organization.value" :label="$t('logo.label')" inline>
      <AgencyLogo :name="org.organization.value.name" :src="smallLogo" size="lg" />
    </SettingsRow>

    <div v-if="status === 'pending' || status === 'idle'" class="px-4 py-3" role="status">
      {{ $t('account.loading') }}
    </div>
    <div v-else-if="error" role="alert" class="space-y-3 px-4 py-3">
      <p class="text-(--app-danger)">{{ $t('account.loadError') }}</p>
      <UButton color="neutral" variant="outline" @click="() => refresh()">
        {{ $t('account.retry') }}
      </UButton>
    </div>
    <form v-else-if="data" :id="formId" novalidate data-brand-form @submit.prevent="save">
      <SettingsRow :label="$t('brand.color')">
        <fieldset class="min-w-0 space-y-3" :disabled="!canEdit">
          <legend class="sr-only">{{ $t('brand.colorLabel') }}</legend>
          <div class="flex flex-wrap gap-2">
            <label
              v-for="c in BRAND_PALETTE"
              :key="c.id"
              :title="$t(`brand.palette.${c.id}`)"
              :data-brand-swatch="c.id"
              class="grid size-11 cursor-pointer place-items-center rounded-full border border-(--app-border-strong) has-checked:outline-2 has-checked:outline-offset-2 has-checked:outline-(--app-text) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--app-focus) has-disabled:cursor-default"
              :style="{ background: c.hex }"
            >
              <input
                type="radio"
                name="brand-color"
                class="sr-only"
                :value="c.hex"
                :checked="form.color === c.hex && form.custom === ''"
                :aria-label="
                  c.id === 'orange'
                    ? `${$t(`brand.palette.${c.id}`)}, ${$t('brand.default')}`
                    : $t(`brand.palette.${c.id}`)
                "
                @change="picked(c.hex)"
              />
              <UIcon
                v-if="form.color === c.hex && form.custom === ''"
                name="i-lucide-check"
                class="size-5"
                :style="{ color: contrastRatio(c.hex, '#ffffff') >= 4.5 ? '#ffffff' : '#242321' }"
                aria-hidden="true"
              />
            </label>
          </div>
          <UFormField
            name="primaryColor"
            :label="$t('brand.custom')"
            :help="customProblem ? undefined : $t('brand.customHelp')"
            :error="customProblem"
            class="max-w-[360px]"
          >
            <UInput
              v-model="form.custom"
              placeholder="#RRGGBB"
              autocomplete="off"
              spellcheck="false"
              maxlength="7"
              class="w-full"
              :ui="{ base: 'bg-(--app-surface) font-mono' }"
              @update:model-value="typed"
            >
              <template #leading>
                <span
                  class="block size-4 rounded-full border border-(--app-border-strong)"
                  :style="{ background: customHex ?? 'transparent' }"
                  aria-hidden="true"
                />
              </template>
            </UInput>
          </UFormField>
        </fieldset>
      </SettingsRow>

      <SettingsRow :label="$t('brand.footer')" :hint="$t('brand.footerHint')" for="brand-footer">
        <UFormField name="emailFooter" class="w-full" :help="$t('brand.footerHelp')">
          <UTextarea
            autocomplete="off"
            id="brand-footer"
            v-model="form.footer"
            class="w-full"
            :rows="3"
            :maxlength="300"
            autoresize
            :disabled="!canEdit"
            :ui="{ base: 'bg-(--app-surface)' }"
          />
        </UFormField>
      </SettingsRow>

      <SettingsRow :label="$t('brand.preview')">
        <!-- always light, as the email and a printed page; the colour is the one being chosen -->
        <div class="grid w-full gap-3 sm:grid-cols-2" data-brand-preview>
          <figure class="min-w-0 overflow-hidden rounded-[10px] border border-(--app-border)">
            <div
              class="flex items-center gap-2.5 px-3 py-2.5"
              :style="{ background: form.color, color: onColor ?? '#242321' }"
            >
              <img
                v-if="smallLogo"
                :src="smallLogo"
                alt=""
                class="size-8 shrink-0 rounded-md bg-white object-contain p-0.5"
              />
              <span class="min-w-0 truncate text-sm font-semibold">{{ agencyName }}</span>
            </div>
            <div class="space-y-1.5 bg-white px-3 py-3 text-[#242321]">
              <p class="text-xs text-[#5F5B55]">{{ $t('brand.sampleClient') }}</p>
              <p class="font-semibold">{{ $t('brand.sampleMonth') }}</p>
              <p class="rounded-md border border-[#E3DFD7] px-2 py-1.5 text-xs">
                {{ $t('brand.samplePost') }}
              </p>
            </div>
            <figcaption class="border-t border-(--app-border) px-3 py-1.5 text-detail">
              {{ $t('brand.previewLink') }}
            </figcaption>
          </figure>
          <figure class="min-w-0 overflow-hidden rounded-[10px] border border-(--app-border)">
            <div class="h-1.5" :style="{ background: form.color }" />
            <div class="space-y-2.5 bg-white px-3 py-3 text-[#242321]">
              <img
                v-if="smallLogo"
                :src="smallLogo"
                alt=""
                class="size-8 rounded-md object-contain"
              />
              <p v-else class="text-sm font-semibold">{{ agencyName }}</p>
              <p class="font-semibold">{{ $t('brand.sampleTitle') }}</p>
              <span
                data-accent
                class="inline-block rounded-md border-2 border-[#242321] px-3 py-1 text-xs font-semibold"
                :style="{ background: form.color, color: onColor ?? '#242321' }"
                >{{ $t('brand.sampleButton') }}</span
              >
              <p
                v-if="footerLines"
                class="border-t border-[#E3DFD7] pt-2 text-[11px]/4 whitespace-pre-line"
              >
                {{ footerLines }}
              </p>
              <p class="text-[11px]/4 font-semibold text-[#5F5B55]">{{ $t('brand.sentWith') }}</p>
            </div>
            <figcaption class="border-t border-(--app-border) px-3 py-1.5 text-detail">
              {{ $t('brand.previewEmail') }}
            </figcaption>
          </figure>
        </div>
      </SettingsRow>
    </form>
    <template v-if="data && (canEdit || state.done || state.problem)" #footer>
      <!-- «Solo l'Owner può cambiarle» is said once, at the top of Generali (review 1/12, n. 18) -->
      <div class="flex flex-wrap items-center gap-3">
        <UButton
          v-if="canEdit"
          type="submit"
          :form="formId"
          color="neutral"
          variant="outline"
          :loading="state.sending"
          :disabled="!dirty"
          >{{ $t('brand.save') }}</UButton
        >
        <p v-if="state.done" role="status" class="text-(--app-success)">
          {{ $t('brand.saved') }}
        </p>
        <p v-if="state.problem" role="alert" class="text-(--app-danger)">{{ state.problem }}</p>
      </div>
    </template>
  </SettingsGroup>
</template>
