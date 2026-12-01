<script setup lang="ts">
/**
 * "Passa la proprietà": to an active Admin with the second factor. The Owner becomes Admin.
 * The request needs a recent confirmation (withReauth of the page).
 */
interface Candidate {
  id: string
  displayName: string
}
const props = defineProps<{ candidates: Candidate[]; withReauth: WithReauth; path: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ done: [] }>()
const { call, failure } = useApi()
const { t } = useI18n()

const chosen = ref('')
const sending = ref(false)
const problem = ref<string | null>(null)
watch(chosen, () => (problem.value = null))
watch(open, (v) => {
  if (v) {
    chosen.value = ''
    problem.value = null
  }
})
const items = computed(() => props.candidates.map((c) => ({ value: c.id, label: c.displayName })))

const field = useTemplateRef<HTMLElement>('field')
// the button stays pressable (aria-disabled): without a choice it leads to the list
async function confirm() {
  if (chosen.value === '') {
    problem.value = t('transfer.pickAdmin')
    field.value?.querySelector<HTMLElement>('[role="radio"]')?.focus()
    return
  }
  sending.value = true
  problem.value = null
  try {
    await props.withReauth(async () => {
      await call('POST', props.path, { userId: chosen.value })
    })
    open.value = false
    emit('done')
  } catch (e) {
    if (!(e instanceof ReauthCancelled)) problem.value = failure(e).message
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('transfer.title')"
    :description="$t('transfer.explain')"
    :ui="DIALOG_UI"
  >
    <template #body>
      <p class="mb-4 text-(--app-text-muted)">{{ $t('transfer.explain') }}</p>
      <p v-if="candidates.length === 0">{{ $t('transfer.noCandidates') }}</p>
      <form v-else id="transfer-owner" novalidate @submit.prevent="confirm">
        <div ref="field">
          <UFormField :label="$t('transfer.to')" name="new-owner">
            <URadioGroup v-model="chosen" :items="items" :ui="{ item: 'min-h-11 items-center' }" />
          </UFormField>
        </div>
        <p v-if="problem" role="alert" class="mt-3 text-detail text-(--app-danger)">
          {{ problem }}
        </p>
      </form>
    </template>
    <!-- the secondary on the left, the main action on the right (DESIGN.md, windows) -->
    <template #footer>
      <UButton
        class="max-md:flex-1 max-md:justify-center"
        color="neutral"
        variant="outline"
        @click="open = false"
      >
        {{ $t('security.cancel') }}
      </UButton>
      <UButton
        v-if="candidates.length > 0"
        type="submit"
        form="transfer-owner"
        class="max-md:flex-1 max-md:justify-center"
        :loading="sending"
        :aria-disabled="chosen === '' || undefined"
      >
        {{ $t('transfer.confirm') }}
      </UButton>
    </template>
  </UModal>
</template>
