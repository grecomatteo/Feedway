<script setup lang="ts">
import { isShipped, type Feature } from '~/features'

const props = defineProps<{ feature?: Feature }>()
const show = computed(() => !isShipped(props.feature))
const { t } = useI18n()
</script>

<template>
  <span v-if="show" class="soon-mark">{{ t('common.soon') }}</span>
</template>
