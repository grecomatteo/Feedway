<script setup lang="ts">
import { parseTime } from '~/utils/day-time'
import { joinTime, stepHours, stepMinutes, typeHours, typeMinutes } from '~/utils/time-field'

/**
 * An hour written, not picked from a list (review 1/12): two boxes «18 : 07» on a 24-hour clock.
 * The cursor moves to the minutes by itself; ↑/↓ change the value (minutes by 5); «:», «.» and →
 * go to the minutes; a paste of «18:07» or «1807» fills both. With `emptyLabel` the field may
 * stay empty and has a ✕ to empty it. The model changes when the field is left or typed full, not
 * at each arrow, so stepping to an hour does not save every hour on the way.
 */
const props = defineProps<{
  /** what the field is, for a screen reader («Ora») */
  label: string
  disabled?: boolean
  /** what the empty field says («Senza ora»): without it the field always has an hour */
  emptyLabel?: string
}>()
const model = defineModel<string>({ required: true })
const { t } = useI18n()

const hh = ref('')
const mm = ref('')
const hours = ref<HTMLInputElement | null>(null)
const minutes = ref<HTMLInputElement | null>(null)

watch(
  model,
  (v) => {
    const [h = '', m = ''] = v ? v.split(':') : []
    hh.value = h
    mm.value = m
  },
  { immediate: true },
)

function commit() {
  const time = joinTime(hh.value, mm.value, props.emptyLabel !== undefined)
  if (time === null) {
    // emptied without a way to be empty: back to the hour it had
    const [h = '', m = ''] = model.value.split(':')
    hh.value = h
    mm.value = m
    return
  }
  const [h = '', m = ''] = time.split(':')
  hh.value = h
  mm.value = m
  if (time !== model.value) model.value = time
}

/** The field is left (not the move from one box to the other): the boxes become the time. */
function leave(e: FocusEvent) {
  const to = e.relatedTarget as Node | null
  if (to && (e.currentTarget as HTMLElement).contains(to)) return
  commit()
}

// a click in a box selects its two digits, as in a segment of the browser's own time field, so
// the next digits replace them: the mouseup would otherwise drop the selection for a caret
function onMouseUp(e: MouseEvent) {
  e.preventDefault()
  ;(e.target as HTMLInputElement).select()
}

function toMinutes() {
  minutes.value?.focus()
  minutes.value?.select()
}
function toHours() {
  hours.value?.focus()
  hours.value?.select()
}

function onHours(e: Event) {
  const box = e.target as HTMLInputElement
  const next = typeHours(box.value)
  hh.value = next.value
  // the box may show what the ref already held («29» after «23»): write it back
  box.value = next.value
  if (next.done) toMinutes()
}
function onMinutes(e: Event) {
  const box = e.target as HTMLInputElement
  const next = typeMinutes(box.value)
  mm.value = next.value
  box.value = next.value
  if (next.done) commit()
}

function step(which: 'h' | 'm', by: number) {
  if (which === 'h') hh.value = stepHours(hh.value, by)
  else mm.value = stepMinutes(mm.value, by)
  if (hh.value === '') hh.value = '00'
  if (mm.value === '') mm.value = '00'
}
const arrow = (e: KeyboardEvent) => (e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0)

function keyHours(e: KeyboardEvent) {
  const by = arrow(e)
  if (e.key === 'Enter') commit()
  else if (by) {
    e.preventDefault()
    step('h', by)
    // the digits stay chosen, so the next ones typed replace them
    void nextTick(() => hours.value?.select())
  } else if ([':', '.', ',', 'ArrowRight'].includes(e.key) && hh.value !== '') {
    e.preventDefault()
    if (hh.value.length === 1) hh.value = hh.value.padStart(2, '0')
    toMinutes()
  }
}
function keyMinutes(e: KeyboardEvent) {
  const by = arrow(e)
  if (e.key === 'Enter') commit()
  else if (by) {
    e.preventDefault()
    step('m', by)
    void nextTick(() => minutes.value?.select())
  } else if (e.key === 'ArrowLeft' || (e.key === 'Backspace' && mm.value === '')) {
    e.preventDefault()
    toHours()
  }
}

function paste(e: ClipboardEvent) {
  const time = parseTime(e.clipboardData?.getData('text') ?? '')
  e.preventDefault()
  if (!time) return
  // the boxes too: the model may already hold this time while the boxes show something else
  ;[hh.value, mm.value] = time.split(':') as [string, string]
  model.value = time
}

function clear() {
  hh.value = ''
  mm.value = ''
  model.value = ''
  toHours()
}

const segment =
  'w-[2.2ch] rounded-[4px] bg-transparent p-0 text-center outline-none placeholder:text-(--app-text-muted) focus:bg-(--app-surface-sunken) disabled:cursor-not-allowed'
</script>

<template>
  <div
    role="group"
    :aria-label="label"
    class="flex h-control items-center gap-2 rounded-control border border-(--app-field-border) bg-(--app-surface) px-2.5 transition-colors focus-within:border-(--app-focus)"
    :class="[
      emptyLabel ? 'min-w-40' : 'w-[6.5rem]',
      disabled ? 'cursor-not-allowed opacity-60' : 'hover:border-(--app-border-strong)',
    ]"
    data-time-field
    @focusout="leave"
  >
    <UIcon
      name="i-lucide-clock"
      class="size-4 shrink-0 text-(--app-text-muted)"
      aria-hidden="true"
    />
    <span class="flex items-center font-medium tabular-nums">
      <input
        ref="hours"
        :value="hh"
        inputmode="numeric"
        autocomplete="off"
        maxlength="2"
        placeholder="--"
        :aria-label="t('timeField.hours', { label })"
        :disabled="disabled"
        :class="segment"
        data-time-hours
        @input="onHours"
        @keydown="keyHours"
        @focus="($event.target as HTMLInputElement).select()"
        @mouseup="onMouseUp"
        @paste="paste"
      />
      <span class="px-px text-(--app-text-muted)" aria-hidden="true">:</span>
      <input
        ref="minutes"
        :value="mm"
        inputmode="numeric"
        autocomplete="off"
        maxlength="2"
        placeholder="--"
        :aria-label="t('timeField.minutes', { label })"
        :disabled="disabled"
        :class="segment"
        data-time-minutes
        @input="onMinutes"
        @keydown="keyMinutes"
        @focus="($event.target as HTMLInputElement).select()"
        @mouseup="onMouseUp"
        @paste="paste"
      />
    </span>
    <span
      v-if="emptyLabel && !hh && !mm"
      class="min-w-0 truncate text-detail text-(--app-text-muted)"
      >{{ emptyLabel }}</span
    >
    <button
      v-else-if="emptyLabel && !disabled"
      type="button"
      class="ms-auto grid size-6 shrink-0 place-items-center rounded-full text-(--app-text-muted) hover:bg-(--app-surface-sunken) hover:text-(--app-text)"
      :aria-label="t('timeField.clear', { label, empty: emptyLabel })"
      data-time-clear
      @click.stop="clear"
    >
      <UIcon name="i-lucide-x" class="size-3.5" aria-hidden="true" />
    </button>
  </div>
</template>
