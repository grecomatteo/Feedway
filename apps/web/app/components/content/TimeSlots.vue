<script setup lang="ts">
import type { TimeSlotDto } from '@app/contracts'

/**
 * «Fasce orarie» (spec §11.6, plan 09 Task 9, Scelta 6): the client's usual times, one row per
 * weekday with its times as chips. Every change saves the whole list at once, as the usual time
 * above does: a chip's «×» takes it off, «Aggiungi» opens a written hour on the day (review 1/12,
 * 24), «Copia il lunedì su mar–ven» gives Tuesday to Friday Monday's times. Without any slot the
 * group is one row, «Nessuna fascia · Aggiungi una fascia». «Prossima fascia libera» in the editor
 * proposes the first one without a post. Who does not manage the client reads them.
 */
const props = defineProps<{ base: string; manages: boolean }>()
const { t } = useI18n()
const { call, failure } = useApi()

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const
const slots = ref<TimeSlotDto[] | null>(null)
const failed = ref(false)
const saving = ref(false)
const state = ref<'idle' | 'saved'>('idle')
const problem = ref<string | null>(null)

async function load() {
  if (!props.base) return
  failed.value = false
  try {
    slots.value = (await call<{ items: TimeSlotDto[] }>('GET', `${props.base}/time-slots`)).items
  } catch {
    failed.value = true
  }
}
watch(
  () => props.base,
  () => void load(),
  { immediate: true },
)

const timesOf = (day: number) =>
  (slots.value ?? []).filter((s) => s.weekday === day).map((s) => s.localTime)

async function save(next: TimeSlotDto[]) {
  const before = slots.value
  slots.value = next
  saving.value = true
  problem.value = null
  state.value = 'idle'
  try {
    slots.value = (
      await call<{ items: TimeSlotDto[] }>('PUT', `${props.base}/time-slots`, { slots: next })
    ).items
    state.value = 'saved'
  } catch (e) {
    problem.value = failure(e).message
    slots.value = before
  } finally {
    saving.value = false
  }
}

const add = (weekday: number, localTime: string) => {
  if (timesOf(weekday).includes(localTime)) return
  void save([...(slots.value ?? []), { weekday, localTime }])
}
const remove = (weekday: number, localTime: string) =>
  void save(
    (slots.value ?? []).filter((s) => !(s.weekday === weekday && s.localTime === localTime)),
  )
function copyMonday() {
  const monday = timesOf(1)
  void save([
    ...(slots.value ?? []).filter((s) => s.weekday === 1 || s.weekday > 5),
    ...[2, 3, 4, 5].flatMap((weekday) => monday.map((localTime) => ({ weekday, localTime }))),
  ])
}
const mondayCopied = computed(() => {
  const monday = timesOf(1).join(',')
  return [2, 3, 4, 5].every((d) => timesOf(d).join(',') === monday)
})

const root = ref<HTMLElement | null>(null)
const dayRow = (day: number) =>
  root.value?.querySelector<HTMLElement>(`[data-slot-day="${String(day)}"]`)

// «Aggiungi» on a day becomes a written hour; the hour, once whole, is added and the keyboard
// goes back to the day's «Aggiungi»
const adding = ref<number | null>(null)
const draft = ref('')
async function startAdd(day: number) {
  adding.value = day
  draft.value = ''
  await nextTick()
  dayRow(day)?.querySelector<HTMLInputElement>('[data-time-hours]')?.focus()
}
async function stopAdd(focus: boolean) {
  const day = adding.value
  adding.value = null
  draft.value = ''
  if (!focus || day === null) return
  await nextTick()
  dayRow(day)?.querySelector<HTMLElement>('[data-add-slot]')?.focus()
}
watch(draft, (time) => {
  if (adding.value === null || !time) return
  // typed whole, the keyboard is still in the field and goes back to «Aggiungi»; left with Tab
  // or a click, it stays where the person sent it
  const field = dayRow(adding.value)?.querySelector('[data-time-field]')
  const inField = !field || field.contains(document.activeElement)
  add(adding.value, time)
  void stopAdd(inField)
})
/** The field is left without an hour: the day shows its «Aggiungi» again. */
function leaveAdd(e: FocusEvent) {
  const to = e.relatedTarget as Node | null
  if (to && (e.currentTarget as HTMLElement).contains(to)) return
  if (!draft.value) void stopAdd(false)
}

// no slot at all: one row instead of seven empty days, until the first is being added
const opened = ref(false)
const none = computed(() => slots.value !== null && slots.value.length === 0 && !opened.value)
// once there were slots, taking off the last one keeps the days (and the keyboard near them)
watch(slots, (s) => {
  if (s && s.length > 0) opened.value = true
})
async function openDays() {
  opened.value = true
  await startAdd(1)
}

const dayName = (day: number) => t(`contentSettings.slots.days.${String(day)}`)
const count = computed(() => (slots.value ? slots.value.length : null))
</script>

<template>
  <section ref="root" :aria-label="$t('contentSettings.slots.title')" data-content-slots>
    <SectionHead :title="$t('contentSettings.slots.title')" :count="count" :level="3">
      <UButton
        v-if="manages && slots && !none"
        size="sm"
        color="neutral"
        variant="outline"
        icon="i-lucide-copy"
        :disabled="saving || timesOf(1).length === 0 || mondayCopied"
        data-copy-monday
        @click="copyMonday"
      >
        {{ $t('contentSettings.slots.copyMonday') }}
      </UButton>
    </SectionHead>
    <p v-if="!none" class="mb-3 text-detail text-(--app-text-muted)">
      {{ $t('contentSettings.slots.text') }}
    </p>
    <LoadFailed v-if="failed" :text="$t('contentSettings.slots.loadError')" @retry="load()" />
    <ListSkeleton v-else-if="!slots" :rows="3" :action="false" />
    <div
      v-else-if="none"
      class="rounded-card border border-(--app-border) bg-(--app-surface)"
      data-no-slots
    >
      <SettingsRow
        :label="$t('contentSettings.slots.none')"
        :hint="$t('contentSettings.slots.text')"
      >
        <UButton
          v-if="manages"
          color="neutral"
          variant="outline"
          icon="i-lucide-plus"
          data-add-first-slot
          @click="openDays"
        >
          {{ $t('contentSettings.slots.addFirst') }}
        </UButton>
      </SettingsRow>
    </div>
    <div v-else class="rounded-card border border-(--app-border) bg-(--app-surface)">
      <SettingsRow v-for="day in DAYS" :key="day" :label="dayName(day)" :data-slot-day="day">
        <ul
          v-if="timesOf(day).length > 0"
          class="contents"
          :aria-label="$t('contentSettings.slots.timesOf', { day: dayName(day) })"
        >
          <li
            v-for="time in timesOf(day)"
            :key="time"
            class="inline-flex h-7 items-center gap-1 rounded-control border border-(--app-border-strong) bg-(--app-surface) ps-2 pe-1 text-detail tabular-nums"
            :class="manages ? '' : 'pe-2'"
            data-time-slot
          >
            {{ formatTime(time) }}
            <button
              v-if="manages"
              type="button"
              class="inline-flex size-5 items-center justify-center rounded-[4px] [@media(hover:none)]:size-7 text-(--app-text-muted) hover:bg-(--app-nav-hover) hover:text-(--app-text) disabled:opacity-50"
              :aria-label="
                $t('contentSettings.slots.remove', { time: formatTime(time), day: dayName(day) })
              "
              :disabled="saving"
              data-remove-slot
              @click="remove(day, time)"
            >
              <UIcon name="i-lucide-x" class="size-3.5" />
            </button>
          </li>
        </ul>
        <span v-else-if="!manages" class="text-(--app-text-muted)">—</span>
        <template v-if="manages">
          <span
            v-if="adding === day"
            class="contents"
            @keydown.esc.stop="stopAdd(true)"
            @focusout="leaveAdd"
          >
            <TimeField
              v-model="draft"
              :label="$t('contentSettings.slots.addTo', { day: dayName(day) })"
              :disabled="saving"
            />
          </span>
          <UButton
            v-else
            size="sm"
            color="neutral"
            variant="outline"
            icon="i-lucide-plus"
            :disabled="saving"
            :aria-label="$t('contentSettings.slots.addTo', { day: dayName(day) })"
            data-add-slot
            @click="startAdd(day)"
          >
            {{ $t('contentSettings.slots.add') }}
          </UButton>
        </template>
      </SettingsRow>
    </div>
    <p
      v-if="state === 'saved' && !saving"
      role="status"
      class="mt-2 text-detail text-(--app-success)"
    >
      {{ $t('contentSettings.savedShort') }}
    </p>
    <p v-if="problem" role="alert" class="mt-2 text-detail text-(--app-danger)">{{ problem }}</p>
  </section>
</template>
