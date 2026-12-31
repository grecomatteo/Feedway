<script setup lang="ts">
/**
 * «Nuovo post» outside a client (spec §11.11, revisione 1.0, 13): the post is always of one
 * client, so the window «Per quale cliente?» asks for it. From a page of the app the shell opens
 * that window over the page (`NewPostChooser`); this page is what an address opened directly
 * shows: the same window over an empty page. With only one client the person goes straight to
 * its editor; with none (a Viewer everywhere) the page does not exist. The day of the «+» of the
 * calendar (`?giorno=`, plan 09 Task 4) goes on to the editor.
 */
definePageMeta({ layout: 'agency' })

const { t } = useI18n()
const route = useRoute()
const chooser = useNewPostChooser()

useHead({ title: () => t('posts.choose.title') })

watchEffect(() => {
  if (chooser.status.value !== 'success') return
  const only = chooser.usable.value.length === 1 ? chooser.usable.value[0] : undefined
  if (only) void navigateTo(chooser.editorOf(only.slug, route.query), { replace: true })
  else if (chooser.usable.value.length === 0)
    showError(createError({ statusCode: 404, statusMessage: 'Not Found' }))
})
const many = computed(() => chooser.status.value === 'success' && chooser.usable.value.length > 1)
onMounted(() => {
  watch(many, (now) => now && chooser.ask(route.query), { immediate: true })
})
</script>

<template>
  <PageShell>
    <template #head>
      <PageHeader :title="$t('client.newPost')" />
    </template>
    <EmptyState
      v-if="many"
      icon="i-lucide-square-pen"
      :title="$t('posts.choose.title')"
      data-new-post-choose
    >
      <UButton color="neutral" variant="outline" @click="chooser.ask(route.query)">
        {{ $t('plan.choose.again') }}
      </UButton>
    </EmptyState>
    <LoadFailed
      v-else-if="chooser.status.value === 'error'"
      :text="$t('workspaces.loadError')"
      @retry="chooser.refresh()"
    />
    <ListSkeleton v-else :label="$t('posts.choose.loading')" :rows="3" />
  </PageShell>
</template>
