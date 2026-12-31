<script setup lang="ts">
import type { PlanItem } from '~/utils/plan'

/** «Sposta…» (spec §11.12): the other way to move a content, for the keyboard and the phone. */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ item: PlanItem | null; today: string }>()
const emit = defineEmits<{ move: [item: PlanItem, day: string] }>()

const day = ref('')
watch(open, (now) => {
  if (now) day.value = props.item?.localDate ?? props.today
})
function submit() {
  if (props.item && day.value && day.value !== props.item.localDate)
    emit('move', props.item, day.value)
  open.value = false
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="item ? $t('plan.move.title', { title: item.title }) : ''"
    :ui="{ content: 'w-[360px]' }"
    data-plan-move
  >
    <template #body>
      <form id="plan-move" class="grid gap-1.5" novalidate @submit.prevent="submit">
        <span class="font-medium" aria-hidden="true">{{ $t('plan.move.to') }}</span>
        <DayField v-model="day" :label="$t('plan.move.to')" :today="today" />
      </form>
    </template>
    <template #footer>
      <UButton color="neutral" variant="ghost" @click="open = false">
        {{ $t('plan.form.cancel') }}
      </UButton>
      <UButton type="submit" form="plan-move">
        {{ $t('plan.move.submit') }}
      </UButton>
    </template>
  </UModal>
</template>
