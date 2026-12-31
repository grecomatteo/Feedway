<script setup lang="ts">
import type {
  DigestChannel,
  MyTelegramBot,
  NotificationChannel,
  NotificationKindName,
  NotificationLevel,
  NotificationPreferences,
  NotificationSettings,
} from '@app/contracts'
import type { NotificationFamily } from '~/utils/notifications'

/**
 * Impostazioni → Notifiche (plan 08 Task 6, §12.3; review 1/12, n. 10): the kinds the person can
 * get in a few families, each with one box per channel and «Personalizza» for the single kinds;
 * then when they arrive: the level below which they stay in the panel, the quiet hours, the
 * morning digest. Saved as soon as something changes, like the rest of the settings. The Telegram
 * column is there only once Telegram is linked: before, its boxes would do nothing.
 */
const props = withDefaults(defineProps<{ alwaysEmail?: boolean }>(), { alwaysEmail: false })
const { t } = useI18n()
/** A box of 16 px, touched on a 44 px square around it: a phone's finger finds it (WCAG 2.5.8). */
const TOUCH_CHECKBOX = {
  base: "relative after:absolute after:-inset-3.5 after:content-['']",
}
const { call, failure } = useApi()

const prefs = ref<NotificationPreferences | null>(null)
const loadFailed = ref(false)
const saved = ref(false)
const problem = ref<string | null>(null)

async function load() {
  loadFailed.value = false
  try {
    prefs.value = await call<NotificationPreferences>('GET', '/api/v1/me/notifications/preferences')
  } catch {
    loadFailed.value = true
  }
}
onMounted(load)

// the same list «Collega Telegram» reads, by its key: one request for both
const { data: telegram } = useFetch<{ bots: MyTelegramBot[] }>('/api/v1/me/telegram', {
  key: 'me-telegram',
  server: false,
  lazy: true,
})
const telegramLinked = computed(() => (telegram.value?.bots ?? []).some((b) => b.linkedAt))

async function send(run: () => Promise<NotificationPreferences>) {
  saved.value = false
  problem.value = null
  try {
    prefs.value = await run()
    saved.value = true
  } catch (e) {
    problem.value = failure(e).message
    // what is on screen goes back to what is saved
    await load()
  }
}

const ALL_CHANNELS: NotificationChannel[] = ['panel', 'telegram', 'email']
const channels = computed(() =>
  ALL_CHANNELS.filter((c) => c !== 'telegram' || telegramLinked.value),
)

const putKind = (kind: NotificationKindName, list: NotificationChannel[] | null) =>
  call<NotificationPreferences>('PUT', '/api/v1/me/notifications/preferences/kinds', {
    kind,
    channels: list,
  })

/** The channels of a kind with one turned on or off, in the contract's order. */
function withChannel(
  list: NotificationChannel[],
  channel: NotificationChannel,
  on: boolean,
): NotificationChannel[] {
  return on
    ? ALL_CHANNELS.filter((c) => c === channel || list.includes(c))
    : list.filter((c) => c !== channel)
}

function toggle(kind: NotificationKindName, channel: NotificationChannel, on: boolean) {
  const row = prefs.value?.kinds.find((k) => k.kind === kind)
  if (!row) return
  row.channels = withChannel(row.channels, channel, on)
  void send(() => putKind(kind, row.channels))
}
const reset = (kind: NotificationKindName) => send(() => putKind(kind, null))

/** The kinds the person gets, by family, in the order of the page. */
const families = computed(() => {
  const kinds = prefs.value?.kinds ?? []
  return NOTIFICATION_FAMILIES.map((family) => ({
    family,
    kinds: kinds.filter((k) => notificationFamily(k.kind) === family),
  })).filter((f) => f.kinds.length > 0)
})
/** A family's box: on when every kind has the channel, half when only some. */
function familyState(family: NotificationFamily, channel: NotificationChannel) {
  const kinds = families.value.find((f) => f.family === family)?.kinds ?? []
  const on = kinds.filter((k) => k.channels.includes(channel)).length
  if (on === 0) return false
  return on === kinds.length ? true : ('indeterminate' as const)
}
/** One click sets the channel for the whole family; half becomes on. */
function toggleFamily(family: NotificationFamily, channel: NotificationChannel) {
  const kinds = families.value.find((f) => f.family === family)?.kinds ?? []
  const on = familyState(family, channel) !== true
  const changed = kinds.filter((k) => k.channels.includes(channel) !== on)
  for (const k of changed) k.channels = withChannel(k.channels, channel, on)
  // one after the other: each answer is the whole preferences, the last one is the truth
  void send(async () => {
    let last = prefs.value as NotificationPreferences
    for (const k of changed) last = await putKind(k.kind, k.channels)
    return last
  })
}
const open = reactive<Partial<Record<NotificationFamily, boolean>>>({})

function saveSettings(change: (s: NotificationSettings) => NotificationSettings) {
  if (!prefs.value) return
  const next = change(structuredClone(toRaw(prefs.value.settings)))
  prefs.value.settings = next
  void send(() => call('PUT', '/api/v1/me/notifications/preferences', next))
}

const levels = computed(() =>
  (['info', 'success', 'warning', 'error', 'critical'] as NotificationLevel[]).map((value) => ({
    value,
    label: t(`notifications.prefs.minLevels.${value}`),
  })),
)
const minLevel = computed({
  get: () => prefs.value?.settings.minLevel ?? 'info',
  set: (minLevel: NotificationLevel) => saveSettings((s) => ({ ...s, minLevel })),
})
const quietOn = computed({
  get: () => prefs.value?.settings.quietHours !== null,
  set: (on: boolean) =>
    saveSettings((s) => ({ ...s, quietHours: on ? { start: '22:00', end: '07:00' } : null })),
})
const quiet = (part: 'start' | 'end') =>
  computed({
    get: () => prefs.value?.settings.quietHours?.[part] ?? '',
    set: (value: string) =>
      saveSettings((s) => ({
        ...s,
        quietHours: s.quietHours ? { ...s.quietHours, [part]: value } : s.quietHours,
      })),
  })
const quietStart = quiet('start')
const quietEnd = quiet('end')
const digestOn = computed({
  get: () => prefs.value?.settings.digest.enabled ?? true,
  set: (enabled: boolean) =>
    saveSettings((s) => ({
      ...s,
      digest: {
        ...s.digest,
        enabled,
        days: enabled && s.digest.days.length === 0 ? [1, 2, 3, 4, 5, 6, 7] : s.digest.days,
      },
    })),
})
const digestTime = computed({
  get: () => prefs.value?.settings.digest.time ?? '08:00',
  set: (time: string) => saveSettings((s) => ({ ...s, digest: { ...s.digest, time } })),
})
const DAYS = [1, 2, 3, 4, 5, 6, 7] as const
function toggleDay(day: number) {
  saveSettings((s) => {
    const days = s.digest.days.includes(day)
      ? s.digest.days.filter((d) => d !== day)
      : [...s.digest.days, day].sort((a, b) => a - b)
    // no day left is the digest off
    return { ...s, digest: { ...s.digest, days, enabled: days.length > 0 && s.digest.enabled } }
  })
}
// the contract's `DigestChannel`, a type only: zod at run time would ask the page for eval
const DIGEST_CHANNELS = ['email', 'telegram'] as const satisfies readonly DigestChannel[]
type DigestChannelName = (typeof DIGEST_CHANNELS)[number]
function toggleDigestChannel(channel: DigestChannelName, on: boolean) {
  saveSettings((s) => {
    const list = DIGEST_CHANNELS.filter((c) => (c === channel ? on : s.digest.channels.includes(c)))
    // the last one stays: a digest goes somewhere, or it is turned off
    return list.length === 0 ? s : { ...s, digest: { ...s.digest, channels: list } }
  })
}
/** Telegram once it is linked, as in the boxes above: before, its box would do nothing. */
const digestChannels = computed(() =>
  DIGEST_CHANNELS.filter((c) => c !== 'telegram' || telegramLinked.value),
)
/** the last one of those on screen stays: a digest goes somewhere, or it is turned off */
const onlyDigestChannel = (channel: DigestChannelName) => {
  const list = prefs.value?.settings.digest.channels ?? []
  const shown = digestChannels.value.filter((c) => list.includes(c))
  return shown.length === 1 && shown[0] === channel
}
/**
 * «Tutto ovunque» left the page (review 1/12): it was for the tests. Whoever still has it on sees
 * it, so it can be turned off and the boxes above mean again what they say.
 */
const everything = computed({
  get: () => prefs.value?.settings.everythingEverywhere ?? false,
  set: (everythingEverywhere: boolean) => saveSettings((s) => ({ ...s, everythingEverywhere })),
})

const kindName = (kind: NotificationKindName) => t(`notifications.kinds.${kindKey(kind)}`)
const familyName = (family: NotificationFamily) => t(`notifications.prefs.families.${family}.title`)
const channelName = (channel: NotificationChannel) => t(`notifications.channels.${channel}`)
const columns = computed(() => `minmax(0,1fr) repeat(${channels.value.length}, 4.5rem)`)
const description = computed(() =>
  telegramLinked.value
    ? t('notifications.prefs.help')
    : `${t('notifications.prefs.help')} ${t('notifications.prefs.telegramLater')}`,
)
</script>

<template>
  <LoadFailed v-if="loadFailed" :text="$t('notifications.prefs.loadError')" @retry="load()" />
  <ListSkeleton
    v-else-if="!prefs"
    :label="$t('notifications.prefs.loading')"
    :rows="5"
    :action="false"
  />
  <template v-else>
    <SettingsGroup
      :title="$t('notifications.prefs.title')"
      :description="description"
      data-notification-kinds
    >
      <template #aside>
        <p role="status" class="text-detail text-(--app-text-muted)">
          <template v-if="saved">{{ $t('account.saved') }}</template>
        </p>
      </template>
      <div
        class="grid items-center gap-x-2 px-4 pt-3 pb-2 text-detail text-(--app-text-muted)"
        :style="{ gridTemplateColumns: columns }"
        aria-hidden="true"
      >
        <span />
        <span v-for="channel in channels" :key="channel" class="text-center">{{
          channelName(channel)
        }}</span>
      </div>
      <div
        v-for="{ family, kinds } in families"
        :key="family"
        class="border-t border-(--app-border)"
        :data-family="family"
      >
        <div
          class="grid items-center gap-x-2 px-4 py-3"
          :style="{ gridTemplateColumns: columns }"
          role="group"
          :aria-label="familyName(family)"
        >
          <div class="min-w-0">
            <p class="font-semibold">{{ familyName(family) }}</p>
            <p class="text-detail text-(--app-text-muted)">
              {{ $t(`notifications.prefs.families.${family}.text`) }}
            </p>
            <button
              type="button"
              class="-mx-1 mt-1 inline-flex min-h-8 items-center gap-1 rounded-control px-1 text-detail font-medium text-(--app-text-muted) outline-none hover:text-(--app-text) focus-visible:ring-2 focus-visible:ring-(--app-focus)"
              :aria-expanded="open[family] === true"
              :aria-controls="`notification-kinds-${family}`"
              @click="open[family] = !open[family]"
            >
              <UIcon
                name="i-lucide-chevron-right"
                class="size-3.5 transition-transform duration-150 motion-reduce:transition-none"
                :class="open[family] ? 'rotate-90' : ''"
                aria-hidden="true"
              />
              {{ $t('notifications.prefs.customize') }}
            </button>
          </div>
          <div v-for="channel in channels" :key="channel" class="flex justify-center">
            <UCheckbox
              :model-value="familyState(family, channel)"
              :aria-label="
                $t('notifications.prefs.channelFor', {
                  channel: channelName(channel),
                  what: familyName(family),
                })
              "
              :ui="TOUCH_CHECKBOX"
              :data-channel="channel"
              @update:model-value="toggleFamily(family, channel)"
            />
          </div>
        </div>
        <ul
          v-show="open[family]"
          :id="`notification-kinds-${family}`"
          class="border-t border-(--app-border) bg-(--app-surface-sunken)"
        >
          <li
            v-for="row in kinds"
            :key="row.kind"
            class="grid min-h-control items-center gap-x-2 border-t border-(--app-border) px-4 py-2 ps-7 first:border-t-0"
            :style="{ gridTemplateColumns: columns }"
            data-kind-row
          >
            <span class="flex min-w-0 flex-wrap items-center gap-x-2">
              <span class="min-w-0">{{ kindName(row.kind) }}</span>
              <span v-if="row.channels.length === 0" class="text-detail text-(--app-text-muted)">{{
                $t('notifications.prefs.off')
              }}</span>
              <UButton
                v-if="row.changed"
                color="neutral"
                variant="outline"
                size="sm"
                :aria-label="$t('notifications.prefs.resetLabel', { kind: kindName(row.kind) })"
                @click="reset(row.kind)"
                >{{ $t('notifications.prefs.reset') }}</UButton
              >
            </span>
            <span v-for="channel in channels" :key="channel" class="flex justify-center">
              <UCheckbox
                :model-value="row.channels.includes(channel)"
                :aria-label="
                  $t('notifications.prefs.channelFor', {
                    channel: channelName(channel),
                    what: kindName(row.kind),
                  })
                "
                :ui="TOUCH_CHECKBOX"
                :data-channel="channel"
                @update:model-value="(on) => toggle(row.kind, channel, on === true)"
              />
            </span>
          </li>
        </ul>
      </div>
      <p
        v-if="problem"
        role="alert"
        class="border-t border-(--app-border) px-4 py-3 text-detail text-(--app-danger)"
      >
        {{ problem }}
      </p>
    </SettingsGroup>

    <SettingsGroup :title="$t('notifications.prefs.when')" data-notification-settings>
      <SettingsRow
        :label="$t('notifications.prefs.minLevel')"
        :hint="$t('notifications.prefs.minLevelHelp')"
        for="notifications-min-level"
      >
        <USelect
          id="notifications-min-level"
          v-model="minLevel"
          :items="levels"
          class="w-full max-w-[360px]"
        />
      </SettingsRow>
      <SettingsRow
        :label="$t('notifications.prefs.quiet')"
        :hint="$t('notifications.prefs.quietHelp')"
        inline
      >
        <USwitch v-model="quietOn" :aria-label="$t('notifications.prefs.quiet')" />
        <template v-if="quietOn" #below>
          <span class="text-(--app-text-muted)">{{ $t('notifications.prefs.quietFrom') }}</span>
          <TimeField v-model="quietStart" :label="$t('notifications.prefs.quietFrom')" />
          <span class="text-(--app-text-muted)">{{ $t('notifications.prefs.quietTo') }}</span>
          <TimeField v-model="quietEnd" :label="$t('notifications.prefs.quietTo')" />
        </template>
      </SettingsRow>
      <SettingsRow
        :label="$t('notifications.prefs.digest')"
        :hint="$t('notifications.prefs.digestHelp')"
        inline
      >
        <USwitch v-model="digestOn" :aria-label="$t('notifications.prefs.digest')" />
        <template v-if="digestOn" #below>
          <span class="text-(--app-text-muted)">{{ $t('notifications.prefs.digestAt') }}</span>
          <TimeField v-model="digestTime" :label="$t('notifications.prefs.digestAt')" />
          <div
            role="group"
            :aria-label="$t('notifications.prefs.digestDays')"
            class="flex gap-1"
            data-digest-days
          >
            <button
              v-for="day in DAYS"
              :key="day"
              type="button"
              :aria-pressed="prefs.settings.digest.days.includes(day)"
              :aria-label="$t(`notifications.prefs.dayNames.${day}`)"
              class="flex size-8 items-center justify-center rounded-full border border-(--app-border-strong) text-detail font-medium text-(--app-text-muted) transition-colors duration-150 outline-none hover:bg-(--app-nav-hover) focus-visible:ring-2 focus-visible:ring-(--app-focus) aria-pressed:border-(--app-text) aria-pressed:bg-(--app-text) aria-pressed:font-semibold aria-pressed:text-(--app-surface)"
              @click="toggleDay(day)"
            >
              {{ $t(`notifications.prefs.days.${day}`) }}
            </button>
          </div>
          <fieldset
            class="m-0 flex w-full min-w-0 flex-wrap items-center gap-x-5 gap-y-2 border-0 p-0"
            data-digest-channels
          >
            <legend class="sr-only">{{ $t('notifications.prefs.digestChannels') }}</legend>
            <UCheckbox
              v-for="channel in digestChannels"
              :key="channel"
              :model-value="prefs.settings.digest.channels.includes(channel)"
              :disabled="onlyDigestChannel(channel)"
              :label="channelName(channel)"
              :data-channel="channel"
              @update:model-value="(on) => toggleDigestChannel(channel, on === true)"
            />
          </fieldset>
        </template>
      </SettingsRow>
      <!-- D-74, D-95 punto 4: who scheduled a post gets this email whatever they choose -->
      <SettingsRow
        v-if="props.alwaysEmail"
        :label="$t('notifications.prefs.emailPostFails')"
        :hint="$t('notifications.prefs.emailPostFailsHelp')"
        inline
        data-always-email
      />
      <SettingsRow
        v-if="everything"
        :label="$t('notifications.prefs.everything')"
        :hint="$t('notifications.prefs.everythingHelp')"
        inline
      >
        <USwitch v-model="everything" :aria-label="$t('notifications.prefs.everything')" />
      </SettingsRow>
    </SettingsGroup>
  </template>
</template>
