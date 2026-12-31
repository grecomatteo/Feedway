<script setup lang="ts">
/**
 * Where Android's share sheet lands (plan 10, Task 9): the service worker kept the files and
 * opened this page, signed in first if needed. With one agency it goes on to that agency's page;
 * with more, the person picks where the files go.
 */
definePageMeta({ layout: 'auth' })
const session = useSession()
const { t } = useI18n()
useHead({ title: () => t('app.share.title') })

const me = computed(() => (session.view.value.state === 'active' ? session.view.value.me : null))
const agencies = computed(() =>
  (me.value?.organizations ?? []).filter((o) => o.status === 'active'),
)

watchEffect(() => {
  const only = agencies.value.length === 1 ? agencies.value[0] : undefined
  if (only) void navigateTo(`/${only.slug}/condividi`, { replace: true })
})
</script>

<template>
  <div class="grid gap-5">
    <div class="grid gap-1 text-center">
      <h1>{{ $t('app.share.title') }}</h1>
      <p v-if="agencies.length > 1" class="text-detail text-(--app-text-muted)">
        {{ $t('app.share.chooseAgency') }}
      </p>
    </div>
    <EmptyState v-if="agencies.length === 0" :title="$t('agencies.empty')" />
    <ListSurface
      v-else-if="agencies.length > 1"
      class="overflow-hidden"
      :label="$t('app.share.chooseAgency')"
    >
      <ListRow v-for="o in agencies" :key="o.id">
        <NuxtLink
          :to="`/${o.slug}/condividi`"
          class="col-span-full -mx-4 flex min-h-row focus-visible:-outline-offset-2! items-center gap-3 px-4 hover:bg-(--app-nav-hover) max-md:-mx-3.5 max-md:px-3.5"
        >
          <Avatar :name="o.name" :src="o.logoUrl" kind="agency" />
          <span class="min-w-0 flex-1 truncate font-semibold">{{ o.name }}</span>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-4 shrink-0 text-(--app-text-muted)"
            aria-hidden="true"
          />
        </NuxtLink>
      </ListRow>
    </ListSurface>
  </div>
</template>
