<script setup lang="ts">
/**
 * A group of the settings (screens 23–26): its title in the system font, 14 semibold, then one
 * white surface with its `SettingsRow`s. The title names the region for a screen reader;
 * `description` is the one line under it, when the group needs one; `#footer` goes under the
 * surface, where a group's «Salva» stands (review 1/12, n. 30).
 */
withDefaults(defineProps<{ title: string; bare?: boolean; description?: string | null }>(), {
  bare: false,
  description: null,
})
const id = useId()
</script>

<template>
  <section :aria-labelledby="id" data-settings-group>
    <div class="mb-2.5 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
      <h2 :id="id" class="min-w-0 flex-1">{{ title }}</h2>
      <slot name="aside" />
      <p v-if="description" class="basis-full text-detail text-(--app-text-muted)">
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
