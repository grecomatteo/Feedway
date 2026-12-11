<script setup lang="ts">
/**
 * Chooses one of the profiles in no client (spec §14.7), for «Sostituisci profilo» and «Aggiungi
 * profilo» on the client's page. The page makes the change; this only asks which profile.
 */
import type { ProfileWithoutClient } from '~/composables/useOrganization'

const open = defineModel<boolean>('open', { required: true })
const props = withDefaults(
  defineProps<{
    title: string
    description: string
    confirm: string
    profiles: ProfileWithoutClient[]
    busy?: boolean
    problem?: string | null
    /** What the change also does, said before it (posts of the profile replaced). */
    warning?: string | null
    /** What a screen reader hears when the window opens, if more than the description. */
    announced?: string | null
  }>(),
  { busy: false, problem: null, warning: null, announced: null },
)
const emit = defineEmits<{ pick: [key: string] }>()
const org = useOrganization()

const choice = ref<string | null>(null)
/** «Sostituisci» pressed with no profile chosen: the list says what it waits for. */
const asked = ref(false)
watch(open, (v) => {
  // nothing is chosen for the person: the change waits for a click
  if (v) {
    choice.value = null
    asked.value = false
  }
})

const handleOf = (a: ProfileWithoutClient['accounts'][number]) =>
  a.platform === 'instagram' && a.username ? `@${a.username}` : a.name
const PLATFORM_ICON: Record<string, string> = {
  instagram: 'i-lucide-instagram',
  facebook: 'i-lucide-facebook',
}
const list = useTemplateRef<HTMLUListElement>('list')
// the button stays pressable (aria-disabled): without a choice it leads to the list
const submit = () => {
  if (props.busy) return
  if (choice.value === null) {
    asked.value = true
    list.value?.querySelector('input')?.focus()
    return
  }
  emit('pick', choice.value)
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="title"
    :description="announced ?? description"
    :ui="DIALOG_UI"
  >
    <template #body>
      <p class="mb-3 text-(--app-text-muted)">{{ description }}</p>
      <WarningNote v-if="warning" :text="warning" class="mb-3" />
      <p v-if="profiles.length === 0" class="text-(--app-text-muted)">
        {{ $t('client.pickNone') }}
        <NuxtLink
          v-if="org.may.value.manageAccounts"
          :to="org.to('/impostazioni/integrazioni/meta')"
          class="underline"
          >{{ $t('client.pickNoneLink') }}</NuxtLink
        >
      </p>
      <form v-else id="pick-profile" novalidate @submit.prevent="submit">
        <fieldset class="min-w-0">
          <!-- the sentence above names the list already: the legend is for a screen reader -->
          <legend class="sr-only">{{ $t('client.pickLegend') }}</legend>
          <ul
            ref="list"
            class="max-h-72 divide-y divide-(--app-border) overflow-y-auto rounded-card border border-(--app-border)"
            :aria-describedby="asked && choice === null ? 'pick-profile-missing' : undefined"
          >
            <li v-for="p in profiles" :key="p.key">
              <label
                class="flex min-h-row cursor-pointer items-center gap-3 px-4 hover:bg-(--app-nav-hover)"
                :class="choice === p.key ? 'bg-(--app-brand-soft)' : ''"
              >
                <input
                  type="radio"
                  name="pick-profile"
                  class="size-5 accent-(--app-text)"
                  :value="p.key"
                  :checked="choice === p.key"
                  @change="choice = p.key"
                />
                <RowAvatar :name="p.name" :src="p.accounts.find((a) => a.avatarUrl)?.avatarUrl" />
                <span class="min-w-0">
                  <span class="block truncate font-semibold">{{ p.name }}</span>
                  <span class="flex flex-wrap gap-x-3 text-detail text-(--app-text-muted)">
                    <span
                      v-for="a in p.accounts"
                      :key="a.id"
                      class="inline-flex items-center gap-1"
                    >
                      <UIcon
                        :name="PLATFORM_ICON[a.platform] ?? 'i-lucide-at-sign'"
                        class="size-3.5"
                        aria-hidden="true"
                      />
                      <span class="sr-only"
                        >{{ $t(`socialAccounts.platform.${a.platform}`) }}:</span
                      >
                      {{ handleOf(a) }}
                    </span>
                  </span>
                </span>
              </label>
            </li>
          </ul>
        </fieldset>
        <p
          v-if="asked && choice === null"
          id="pick-profile-missing"
          role="alert"
          class="mt-3 text-detail text-(--app-danger)"
        >
          {{ $t('client.pickMissing') }}
        </p>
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
        v-if="profiles.length > 0"
        type="submit"
        form="pick-profile"
        class="max-md:flex-1 max-md:justify-center"
        :loading="busy"
        :aria-disabled="choice === null || undefined"
        data-pick-confirm
      >
        {{ confirm }}
      </UButton>
    </template>
  </UModal>
</template>
