<script setup lang="ts">
/**
 * A row of a settings group (D-81): the label on the left, 200 wide, the value and its action on
 * the right; on a phone the value goes under the label. The labels shrink down to 104
 * where the values would have less than 300 (a 1024 px laptop, beside the settings' column), but
 * `SettingsGroup` keeps the 200 on all its rows when one has a `hint`: the values stay in line.
 * `inline` keeps the action at the end of the row on every size (a switch, «Cambia», «Gestisci»),
 * with `hint` under the label («Cambiata il 3 ottobre»). `below` takes a line under both, across
 * the row (the hours of a switch).
 */
withDefaults(
  defineProps<{
    label: string
    inline?: boolean
    for?: string
    hint?: string | null
    /** the hint's id, for an `aria-describedby` on the control */
    hintId?: string
  }>(),
  { inline: false, for: undefined, hint: null, hintId: undefined },
)
</script>

<template>
  <div
    class="grid min-h-15 items-center gap-x-6 border-t border-(--app-border) px-4 py-3 first:border-t-0 max-md:gap-y-2"
    :class="[
      inline
        ? 'grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3'
        : 'grid-cols-[var(--settings-label,clamp(104px,100%-324px,200px))_minmax(0,1fr)] max-md:grid-cols-1',
      $slots.below ? 'gap-y-3' : '',
    ]"
    data-settings-row
    :data-settings-hinted="!inline && ($props.hint || $slots.hint) ? '' : undefined"
  >
    <div class="min-w-0">
      <component :is="$props.for ? 'label' : 'span'" :for="$props.for" class="block font-medium">
        {{ label }}
      </component>
      <span v-if="hint" :id="hintId" class="block text-detail text-(--app-text-muted)">{{
        hint
      }}</span>
      <slot name="hint" />
    </div>
    <div class="flex min-w-0 flex-wrap items-center gap-3" :class="inline ? 'justify-end' : ''">
      <slot />
    </div>
    <div v-if="$slots.below" class="col-span-full flex min-w-0 flex-wrap items-center gap-3">
      <slot name="below" />
    </div>
  </div>
</template>
