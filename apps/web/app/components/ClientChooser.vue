<script setup lang="ts">
/**
 * «Per quale cliente?» (revisione 1.0, 12 e 13): one window for everything that is of one client
 * and starts from «Tutti i clienti», the plan and a new post. The same list as the client selector
 * (`ContextSwitcherPanel`): a search, the clients with their square and the dot of what needs a
 * hand, those first. The search is a combobox: the arrows move through the list, Enter picks. On a
 * phone a sheet from the bottom.
 */
export interface ClientChoice {
  workspace: WorkspaceView
  /** a quiet word after the name («Solo lettura») */
  note?: string | null
}
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  clients: ClientChoice[]
  /** what the window says when there is no client to choose */
  none?: string
}>()
const emit = defineEmits<{ choose: [slug: string] }>()

const id = useId()
const problemOf = useClientProblem()
const query = ref('')
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const options = computed(() => {
  const q = fold(query.value.trim())
  const all = props.clients
    .filter((c) => q === '' || fold(c.workspace.name).includes(q))
    .map((c) => ({ ...c, problem: problemOf(c.workspace) }))
  // the clients that need a hand first, each group in its own order
  return [...all.filter((c) => c.problem), ...all.filter((c) => !c.problem)]
})

const active = ref(0)
const keyboarding = ref(false)
watch(query, () => (active.value = 0))
watch(open, (now) => {
  if (!now) return
  query.value = ''
  active.value = 0
  keyboarding.value = false
})
const optionId = (i: number) => `${id}-option-${String(i)}`

function pick(slug: string) {
  open.value = false
  emit('choose', slug)
}
function onKey(event: KeyboardEvent) {
  const count = options.value.length
  if (count === 0) return
  keyboarding.value = true
  if (event.key === 'ArrowDown') active.value = (active.value + 1) % count
  else if (event.key === 'ArrowUp') active.value = (active.value - 1 + count) % count
  else if (event.key === 'Enter') {
    const option = options.value[active.value]
    if (option) pick(option.workspace.slug)
  } else return
  event.preventDefault()
  document.getElementById(optionId(active.value))?.scrollIntoView({ block: 'nearest' })
}
function hover(i: number) {
  active.value = i
  keyboarding.value = false
}
// on a phone the keyboard would cover the sheet: the search waits for a tap
const input = ref<HTMLInputElement | null>(null)
function focusSearch(event: Event) {
  if (window.matchMedia('(max-width: 47.99rem)').matches) return
  event.preventDefault()
  input.value?.focus()
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('clientChooser.title')"
    :description="$t('clientChooser.title')"
    :close="false"
    :content="{ onOpenAutoFocus: focusSearch }"
    :ui="{
      ...DIALOG_UI,
      content: `${DIALOG_UI.content} w-[400px]`,
      body: 'px-3.5 pt-2 pb-3.5 sm:px-3.5 sm:pt-2 sm:pb-3.5 max-md:pb-6',
      header: 'min-h-0 border-0 px-5 pt-5 pb-1',
    }"
    data-client-chooser
  >
    <template #body>
      <p v-if="clients.length === 0" class="px-1.5 pb-1.5 text-(--app-text-muted)">
        {{ none ?? $t('context.none') }}
      </p>
      <template v-else>
        <label
          class="mx-0.5 mb-2 flex items-center gap-2 rounded-control border border-(--app-field-border) bg-(--app-surface) px-2.5 focus-within:border-(--app-text) focus-within:ring-1 focus-within:ring-(--app-text) max-md:h-11 md:h-[34px]"
        >
          <UIcon
            name="i-lucide-search"
            class="size-4 shrink-0 text-(--app-text-muted)"
            aria-hidden="true"
          />
          <input
            ref="input"
            v-model="query"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            :aria-controls="`${id}-list`"
            :aria-activedescendant="options.length ? optionId(active) : undefined"
            :aria-label="$t('context.search')"
            :placeholder="$t('context.search')"
            autocomplete="off"
            class="h-full min-w-0 flex-1 bg-transparent outline-none! placeholder:text-(--app-text-muted)"
            @keydown="onKey"
          />
        </label>
        <ul
          :id="`${id}-list`"
          role="listbox"
          :aria-label="$t('clientChooser.title')"
          class="max-h-[min(60vh,22rem)] overflow-x-hidden overflow-y-auto"
        >
          <li
            v-for="(option, i) in options"
            :id="optionId(i)"
            :key="option.workspace.id"
            role="option"
            :aria-selected="i === active"
            :data-active="(keyboarding && i === active) || undefined"
            class="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 hover:bg-(--app-nav-hover) aria-selected:bg-(--app-nav-hover) data-active:outline-2 data-active:-outline-offset-2 data-active:outline-(--app-focus) max-md:min-h-12"
            @click="pick(option.workspace.slug)"
            @mousemove="hover(i)"
          >
            <Avatar
              :name="option.workspace.name"
              :src="option.workspace.photoUrl ?? null"
              kind="client"
              :size="22"
            />
            <span class="min-w-0 flex-1 truncate">{{ option.workspace.name }}</span>
            <span v-if="option.note" class="shrink-0 text-detail text-(--app-text-muted)">
              {{ option.note }}
            </span>
            <template v-if="option.problem">
              <span
                class="me-1 size-2 shrink-0 rounded-full ring-3"
                :class="
                  option.problem === 'notOut'
                    ? 'bg-(--app-danger) ring-(--app-danger-soft)'
                    : 'bg-(--app-warning-dot) ring-(--app-warning-soft)'
                "
                :data-problem="option.problem"
                aria-hidden="true"
              />
              <span class="sr-only">, {{ $t(`context.problem.${option.problem}`) }}</span>
            </template>
          </li>
          <li
            v-if="options.length === 0"
            role="presentation"
            class="flex min-h-9 items-center px-2 text-(--app-text-muted) max-md:min-h-12"
          >
            {{ $t('context.noMatch') }}
          </li>
        </ul>
      </template>
    </template>
  </UModal>
</template>
