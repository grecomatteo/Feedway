<script setup lang="ts">
/**
 * The head of a section (D-81): the title in the system font, 14 semibold, its count in the muted
 * colour, and a link («Tutti i …») or a small action on the right. 32 high, 8 above the content.
 * `description` is the one line of 13 under the title, about the whole section.
 */
withDefaults(
  defineProps<{
    title: string
    count?: number | null
    level?: 2 | 3
    description?: string | null
  }>(),
  { count: null, level: 2, description: null },
)
</script>

<template>
  <div class="mb-2" data-section-head>
    <div class="flex h-8 items-center gap-2">
      <component :is="`h${level}`" class="min-w-0 truncate">
        {{ title }}
        <span v-if="count !== null" class="font-normal text-(--app-text-muted) tabular-nums">{{
          count
        }}</span>
      </component>
      <span class="flex-1" />
      <slot />
    </div>
    <p v-if="description" class="pb-1 text-detail text-(--app-text-muted)">{{ description }}</p>
  </div>
</template>
