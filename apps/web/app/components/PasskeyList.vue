<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

interface Passkey {
  id: string
  name: string | null
  createdAt: string | null
}

const props = defineProps<{
  passkeys: Passkey[]
  /** The role requires 2FA and this is the only factor left. */
  lastFactor: boolean
  withReauth: WithReauth
}>()
const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const { call, failure } = useApi()
const passkey = usePasskey()

const sending = ref<string | null>(null)
const problem = ref<string | null>(null)
const done = useFlash()
const renaming = ref<string | null>(null)
const newName = ref('')

const label = (p: Passkey) => p.name ?? t('security.passkeys.unnamed')

async function run(key: string, action: () => Promise<void>, success: string) {
  sending.value = key
  problem.value = null
  done.value = null
  try {
    await action()
    done.value = success
    emit('changed')
  } catch (e) {
    if (e instanceof ReauthCancelled) return
    problem.value =
      passkey.ceremonyProblem(e, t('security.passkeys.cancelled')) ?? failure(e).message
  } finally {
    sending.value = null
  }
}

const add = () =>
  run(
    'add',
    // a new way in needs a recent sign-in or confirmation (security review 1.0, 1.1)
    () =>
      props.withReauth(async () => {
        await passkey.register(t('security.passkeys.defaultName'))
      }),
    t('security.passkeys.added'),
  )

function startRename(p: Passkey) {
  renaming.value = p.id
  newName.value = p.name ?? ''
}
const saveRename = (p: Passkey) =>
  run(
    p.id,
    async () => {
      await call('POST', '/api/auth/passkey/update-passkey', {
        id: p.id,
        name: newName.value.trim(),
      })
      renaming.value = null
    },
    t('security.passkeys.renamed'),
  )
const remove = (p: Passkey) =>
  run(
    p.id,
    () =>
      props.withReauth(async () => {
        await call('POST', '/api/auth/passkey/delete-passkey', { id: p.id })
      }),
    t('security.passkeys.removed'),
  )
const actions = (p: Passkey): DropdownMenuItem[][] => [
  [
    {
      label: t('security.passkeys.rename'),
      icon: 'i-lucide-pencil',
      onSelect: () => startRename(p),
    },
  ],
  [
    {
      label: t('security.passkeys.remove'),
      icon: 'i-lucide-trash-2',
      color: 'error',
      disabled: props.lastFactor || sending.value === p.id,
      onSelect: () => void remove(p),
    },
  ],
]
</script>

<template>
  <!-- in the window of Sicurezza (screen 24): its title and its line already say what these are -->
  <section :aria-label="$t('security.passkeys.title')" class="space-y-4">
    <p v-if="props.passkeys.length === 0" class="text-detail text-(--app-text-muted)">
      {{ $t('security.passkeys.empty') }}
    </p>
    <ul
      v-else
      class="divide-y divide-(--app-border) rounded-card border border-(--app-border) bg-(--app-surface)"
      :aria-label="$t('security.passkeys.title')"
    >
      <li
        v-for="p in props.passkeys"
        :key="p.id"
        class="flex min-h-row flex-wrap items-center justify-between gap-3 px-4 py-2"
      >
        <form
          v-if="renaming === p.id"
          class="flex w-full flex-wrap items-end gap-3"
          novalidate
          @submit.prevent="saveRename(p)"
        >
          <UFormField
            :label="$t('security.passkeys.name')"
            :name="`passkey-name-${p.id}`"
            class="grow"
          >
            <UInput v-model="newName" maxlength="60" class="w-full" />
          </UFormField>
          <UButton type="submit" color="neutral" variant="outline" :loading="sending === p.id">
            {{ $t('account.save') }}
          </UButton>
          <UButton color="neutral" variant="ghost" @click="renaming = null">
            {{ $t('security.cancel') }}
          </UButton>
        </form>
        <template v-else>
          <div>
            <p class="font-semibold">{{ label(p) }}</p>
            <p v-if="p.createdAt" class="text-detail text-(--app-text-muted)">
              {{ $t('security.passkeys.created', { date: formatDate(p.createdAt) }) }}
            </p>
          </div>
          <RowActions :name="label(p)" :items="actions(p)" />
        </template>
      </li>
    </ul>
    <NoteLine
      v-if="props.lastFactor && props.passkeys.length > 0"
      :text="$t('security.lastFactor')"
    />

    <p v-if="problem" role="alert" class="text-detail text-(--app-danger)">{{ problem }}</p>
    <p v-if="done" role="status" class="text-detail text-(--app-text-muted)">{{ done }}</p>

    <UButton
      v-if="passkey.supported()"
      color="neutral"
      variant="outline"
      icon="i-lucide-fingerprint"
      :loading="sending === 'add'"
      @click="add"
    >
      {{ $t('security.passkeys.add') }}
    </UButton>
    <p v-else class="text-detail text-(--app-text-muted)">
      {{ $t('security.passkeys.unsupported') }}
    </p>
  </section>
</template>
