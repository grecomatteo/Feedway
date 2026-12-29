<script setup lang="ts">
/**
 * How a group of rules of the agency or of a client saves (DESIGN.md «Impostazioni»): one «Salva»
 * under the group, outlined, on only when something changed; beside it «Salvato» or what went
 * wrong. A person's own preferences save by themselves instead. It stands inside the group's
 * form, or names it with `form`.
 */
defineProps<{
  dirty: boolean
  sending: boolean
  done?: boolean
  problem?: string | null
  /** the form it submits, when it stands outside it */
  form?: string
}>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-3" data-save-row>
    <UButton
      type="submit"
      :form="form"
      color="neutral"
      variant="outline"
      :loading="sending"
      :disabled="!dirty"
      >{{ $t('account.save') }}</UButton
    >
    <p v-if="problem" role="alert" class="text-detail text-(--app-danger)">{{ problem }}</p>
    <p v-else-if="done && !dirty" role="status" class="text-detail text-(--app-text-muted)">
      {{ $t('account.saved') }}
    </p>
  </div>
</template>
