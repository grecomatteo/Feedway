<script setup lang="ts">
/**
 * A page of the panel that is not there for this person: its title, one line that says why and
 * one way out. It keeps the panel around it, so nobody lands on a sentence alone on a white page.
 * A wrong address, or a page of a role they do not have, is the app's 404 (`error.vue`).
 */
defineProps<{ title: string; text: string; detail?: string; to: string; action: string }>()
</script>

<template>
  <PageShell :title="title">
    <div role="alert" data-page-missing>
      <EmptyState :title="text" :text="detail" icon="i-lucide-eye-off">
        <UButton :to="to" color="neutral" variant="outline">{{ action }}</UButton>
      </EmptyState>
    </div>
  </PageShell>
</template>
