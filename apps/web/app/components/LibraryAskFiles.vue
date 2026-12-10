<script setup lang="ts">
/**
 * «Chiedi file al cliente» (2.2.7): a link to the page where the client picks photos and videos,
 * as a chat's `create_upload_link` makes it, open three days. The files arrive in the folder
 * shown, as the person who asked. The address carries the token: shown once, to copy.
 */
const props = defineProps<{ workspace: WorkspaceView; folderId: string | null }>()
const { call, failure } = useApi()
const org = useOrganization()

interface AskedLink {
  url: string
  expiresAt: string
  maxFiles: number
}
const open = ref(false)
const busy = ref(false)
const problem = ref<string | null>(null)
const link = ref<AskedLink | null>(null)

async function start() {
  open.value = true
  busy.value = true
  problem.value = null
  link.value = null
  try {
    link.value = await call<AskedLink>(
      'POST',
      org.api(`/workspaces/${encodeURIComponent(props.workspace.id)}/upload-links`),
      { folderId: props.folderId },
    )
  } catch (e) {
    problem.value = failure(e).message
  } finally {
    busy.value = false
  }
}
defineExpose({ start })
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('askFiles.title', { client: workspace.name })"
    :ui="DIALOG_UI"
  >
    <template #body>
      <div class="grid gap-4" data-ask-files>
        <p class="max-w-[60ch]">{{ $t('askFiles.intro', { client: workspace.name }) }}</p>
        <p v-if="busy" role="status" class="text-(--app-text-muted)">
          {{ $t('askFiles.making') }}
        </p>
        <p v-else-if="problem" role="alert" class="text-(--app-danger)">{{ problem }}</p>
        <template v-else-if="link">
          <CopyLinkField :url="link.url" :label="$t('askFiles.link')" />
          <p class="text-detail text-(--app-text-muted)">
            {{
              $t('askFiles.until', {
                when: formatDate(link.expiresAt, { time: true }),
                n: link.maxFiles,
              })
            }}
          </p>
        </template>
      </div>
    </template>
    <template #footer>
      <UButton
        v-if="problem"
        color="neutral"
        variant="outline"
        class="max-md:flex-1 max-md:justify-center"
        @click="start"
        >{{ $t('askFiles.retry') }}</UButton
      >
      <UButton class="max-md:flex-1 max-md:justify-center" @click="open = false">{{
        $t('askFiles.done')
      }}</UButton>
    </template>
  </UModal>
</template>
