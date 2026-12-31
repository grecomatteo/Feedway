<script setup lang="ts">
/**
 * A group of the settings (screens 23–26): its title in the system font, 14 semibold, then one
 * white surface with its `SettingsRow`s. The title names the region for a screen reader;
 * `description` is the one line under it, when the group needs one; `#footer` goes under the
 * surface, where a group's «Salva» stands (review 1/12, n. 30).
 */
withDefaults(
  defineProps<{
    title: string
    bare?: boolean
    description?: string | null
    count?: number | null
  }>(),
  { bare: false, description: null, count: null },
)
const id = useId()
</script>

<template>
  <section
    :aria-labelledby="id"
    class="has-[[data-settings-hinted]]:[--settings-label:200px]"
    data-settings-group
  >
    <div class="mb-2.5">
      <!-- what belongs beside the title goes under it when a phone has no room for both -->
      <div class="flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h2 :id="id" class="min-w-0">
          {{ title }}
          <span v-if="count !== null" class="font-normal text-(--app-text-muted) tabular-nums">{{
            count
          }}</span>
        </h2>
        <div
          v-if="$slots.aside"
          class="flex max-w-full items-center gap-2 text-detail [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap"
        >
          <slot name="aside" />
        </div>
      </div>
      <p v-if="description" class="mt-0.5 max-w-prose text-detail text-(--app-text-muted)">
        {{ description }}
      </p>
    </div>
    <slot v-if="bare" />
    <div v-else class="rounded-card border border-(--app-border) bg-(--app-surface)">
      <slot />
    </div>
    <div v-if="$slots.footer" class="mt-3">
      <slot name="footer" />
    </div>
  </section>
</template>
