<script setup lang="ts">
/**
 * «Abbina ai clienti» (spec §14.7, plan 04 Task 5c): what a connection found, one proposed client
 * per profile. Pairs come only from the platform's own link; joining two rows is always the
 * person's choice. Nothing becomes a client without «Crea N clienti»; what is not ticked is
 * imported anyway and waits in «Sistemali». On a phone (variant B, Matteo 14/11) a switch says
 * whether the row becomes a client, and a tap on the row opens a sheet with its name and actions.
 */
import type { ImportableAccount } from '@app/contracts'
import { proposeClients } from '@app/domain'
import type { DropdownMenuItem } from '@nuxt/ui'

const props = withDefaults(
  defineProps<{
    accounts: ImportableAccount[]
    path: string
    /** Its title's level in the page that holds it. */
    headingLevel?: 3 | 4
    /** After the import, stay on the page (the first setup shows its last step) instead of Clienti. */
    stay?: boolean
  }>(),
  { headingLevel: 3, stay: false },
)
const emit = defineEmits<{ done: []; revived: [] }>()
const { t } = useI18n()
const { call, failure } = useApi()
const org = useOrganization()
const { data: workspaces } = useWorkspaces()
const lastImport = useClientImport()

type Why = 'paired' | 'instagram_only' | 'facebook_only' | 'merged'
interface Row {
  key: string
  accounts: ImportableAccount[]
  name: string
  why: Why
  on: boolean
  /** «Aggiungi a un cliente esistente»: the client it goes to. */
  target: { id: string; name: string } | null
}

/**
 * A profile of a client whose account is inactive in Feedway and back on Meta (test of 0.20.0,
 * E.2.4): the import makes it active again and leaves it in its clients. Only its own accounts
 * that are inactive go: the other half of a pair, working, changes nothing.
 */
interface Revive {
  key: string
  accounts: ImportableAccount[]
  name: string
  externalIds: string[]
  state: 'idle' | 'sending' | 'done'
}

const IMPORTABLE = new Set(['to_import', 'imported'])
const rows = ref<Row[]>([])
const already = ref<{ key: string; accounts: ImportableAccount[]; name: string }[]>([])
const revive = ref<Revive[]>([])
const blocked = computed(() => props.accounts.filter((a) => !IMPORTABLE.has(a.state)))
/** In a client, and `to_import`: inactive, or of a connection that no longer works. */
const comesBack = (a: ImportableAccount) => a.inClient && a.state === 'to_import'

function propose() {
  const proposals = proposeClients(props.accounts.filter((a) => IMPORTABLE.has(a.state)))
  rows.value = proposals
    .filter((p) => !p.inClient)
    .map((p) => ({
      key: p.key,
      accounts: p.accounts,
      name: p.name,
      why: p.together,
      on: p.checked,
      target: null,
    }))
  already.value = proposals
    .filter((p) => p.inClient && !p.accounts.some(comesBack))
    .map((p) => ({ key: p.key, accounts: p.accounts, name: p.name }))
  revive.value = proposals
    .filter((p) => p.inClient && p.accounts.some(comesBack))
    .map((p) => ({
      key: p.key,
      accounts: p.accounts,
      name: p.name,
      externalIds: p.accounts.filter(comesBack).map((a) => a.externalId),
      state: 'idle',
    }))
}
watch(() => props.accounts, propose, { immediate: true })

const PLATFORM_ICON: Record<string, string> = {
  instagram: 'i-lucide-instagram',
  facebook: 'i-lucide-facebook',
}
const iconOf = (platform: string) => PLATFORM_ICON[platform] ?? 'i-lucide-at-sign'
const handleOf = (a: ImportableAccount) =>
  a.platform === 'instagram' && a.username ? `@${a.username}` : a.name
const avatarOf = (r: { accounts: ImportableAccount[] }) =>
  r.accounts.find((a) => a.avatarUrl)?.avatarUrl ?? null
/** Under the name on a phone: the handle of a pair, the reason for one alone. */
const detailOf = (r: Row) => {
  if (r.target) return t('clients.match.goesTo', { name: r.target.name })
  if (!r.on) return t('clients.match.notClient')
  const [first] = r.accounts
  return r.why === 'instagram_only' || r.why === 'facebook_only' || !first
    ? t(`clients.match.why.${r.why}`)
    : handleOf(first)
}

const creating = computed(() => rows.value.filter((r) => r.on && r.target === null))
const left = computed(() => rows.value.filter((r) => !r.on))
const total = computed(
  () =>
    rows.value.length +
    already.value.length +
    revive.value.length +
    new Set(blocked.value.map((a) => a.pageId ?? a.externalId)).size,
)

// ---- «Unisci con…» and «Aggiungi a un cliente esistente»
const merging = ref<Row | null>(null)
const mergeOpen = computed({
  get: () => merging.value !== null,
  set: (v) => {
    if (!v) merging.value = null
  },
})
function mergeWith(other: Row) {
  const row = merging.value
  if (!row) return
  row.accounts = [...row.accounts, ...other.accounts]
  row.why = 'merged'
  row.on = true
  rows.value = rows.value.filter((r) => r !== other)
  merging.value = null
}
const placing = ref<Row | null>(null)
const placeOpen = computed({
  get: () => placing.value !== null,
  set: (v) => {
    if (!v) placing.value = null
  },
})
const activeClients = computed(() =>
  (workspaces.value?.items ?? []).filter(
    (w) => w.archivedAt === null && (w.myRole === 'owner' || w.myRole === 'admin'),
  ),
)
function placeIn(w: { id: string; name: string }) {
  const row = placing.value
  if (!row) return
  row.target = { id: w.id, name: w.name }
  row.on = true
  placing.value = null
}

/** «Rinomina» moves to the name field once the menu has closed and handed the focus back. */
function focusName(r: Row) {
  const start = performance.now()
  const step = () => {
    if (document.querySelector('[role="menu"]') && performance.now() - start < 1000)
      return requestAnimationFrame(step)
    requestAnimationFrame(() => document.getElementById(`match-name-${r.key}`)?.focus())
  }
  requestAnimationFrame(step)
}

function actions(r: Row): DropdownMenuItem[][] {
  return [
    [
      {
        label: t('clients.match.rename'),
        icon: 'i-lucide-pencil',
        onSelect: () => focusName(r),
      },
      {
        label: t('clients.match.merge'),
        icon: 'i-lucide-link',
        disabled: rows.value.length < 2,
        onSelect: () => (merging.value = r),
      },
      r.target
        ? {
            label: t('clients.match.leaveExisting'),
            icon: 'i-lucide-plus',
            onSelect: () => (r.target = null),
          }
        : {
            label: t('clients.match.existing'),
            icon: 'i-lucide-briefcase',
            onSelect: () => (placing.value = r),
          },
    ],
  ]
}

// ---- the sheet of a row, on a phone
const sheet = ref<Row | null>(null)
const sheetOpen = computed({
  get: () => sheet.value !== null,
  set: (v) => {
    if (!v) sheet.value = null
  },
})
/** The sheet keeps the name it opened with: renaming in it does not rename the sheet. */
const sheetTitle = ref('')
watch(sheet, (row) => {
  if (row) sheetTitle.value = t('clients.match.sheet', { name: row.name })
})
function fromSheet(next: 'merge' | 'existing' | 'toggle') {
  const row = sheet.value
  if (!row) return
  sheet.value = null
  if (next === 'merge') merging.value = row
  else if (next === 'existing') placing.value = row
  else {
    row.on = !row.on
    if (!row.on) row.target = null
  }
}

// the found profiles come below the guide: bring them into view, and the focus with them
const heading = ref<HTMLElement | null>(null)
// open on a computer, only the count on a phone
const alreadyOpen = ref(true)
onMounted(() => {
  alreadyOpen.value = window.matchMedia('(min-width: 1024px)').matches
  heading.value?.scrollIntoView({ block: 'start' })
  heading.value?.focus({ preventScroll: true })
})

// ---- confirm
const sending = ref<'create' | 'later' | null>(null)
const problem = ref<string | null>(null)
const ids = (r: { accounts: ImportableAccount[] }) => r.accounts.map((a) => a.externalId)

async function submit(mode: 'create' | 'later') {
  // one import at a time: «Decido dopo» and «Crea» are both on screen on a phone
  if (rows.value.length === 0 || sending.value !== null) return
  sending.value = mode
  problem.value = null
  const chosen = mode === 'create'
  try {
    const result = await call<{
      created: { id: string }[]
      undo: { workspaceIds: string[]; assignments: { workspaceId: string; accountId: string }[] }
    }>('POST', props.path, {
      externalIds: rows.value.flatMap(ids),
      newWorkspaces: chosen
        ? creating.value.map((r) => ({ name: r.name.trim(), externalIds: ids(r) }))
        : [],
      assignTo: chosen
        ? rows.value
            .filter((r) => r.on && r.target !== null)
            .map((r) => ({ workspaceId: r.target!.id, externalIds: ids(r) }))
        : [],
    })
    lastImport.value =
      result.undo.workspaceIds.length + result.undo.assignments.length > 0
        ? { created: result.created.length, undo: result.undo }
        : null
    await refreshNuxtData(`workspaces-${org.slug.value}`)
    emit('done')
    if (!props.stay) await navigateTo(org.to('/spazi'))
  } catch (e) {
    problem.value = failure(e).message
  } finally {
    sending.value = null
  }
}

/** «Riattiva»: the same import, with no client to create or fill: it stays in its own. */
const reviveProblem = ref<string | null>(null)
/** Said by screen readers once a profile is back; the focus goes to the section's title. */
const reviveSaid = ref('')
const reviveTitle = ref<HTMLElement | null>(null)
async function reactivate(r: Revive) {
  if (r.state !== 'idle' || sending.value !== null) return
  r.state = 'sending'
  reviveProblem.value = null
  try {
    await call('POST', props.path, { externalIds: r.externalIds, newWorkspaces: [], assignTo: [] })
    r.state = 'done'
    reviveSaid.value = t('clients.match.revivedOf', { name: r.name })
    await nextTick()
    reviveTitle.value?.focus()
    await Promise.all([
      refreshNuxtData(`workspaces-${org.slug.value}`),
      refreshNuxtData(`accounts-${org.slug.value}`),
    ])
    emit('revived')
  } catch (e) {
    r.state = 'idle'
    reviveProblem.value = failure(e).message
  }
}

const createLabel = computed(() =>
  t('clients.match.create', { n: creating.value.length }, creating.value.length),
)
const restText = computed(() => {
  const [only] = left.value
  if (left.value.length === 1 && only) return t('clients.match.restOne', { name: only.name })
  return left.value.length > 1
    ? t('clients.match.rest', { n: left.value.length }, left.value.length)
    : ''
})

const head = computed(() => [
  { label: t('clients.match.column.choose'), hidden: true as const },
  t('clients.match.column.client'),
  t('clients.match.column.profiles'),
  t('clients.match.column.why'),
  { label: t('clients.match.column.actions'), hidden: true as const },
])
</script>

<template>
  <section class="space-y-4" :aria-labelledby="'match-title'">
    <div class="flex items-start justify-between gap-4">
      <div>
        <component
          :is="`h${headingLevel}`"
          id="match-title"
          ref="heading"
          tabindex="-1"
          class="scroll-mt-6 font-display text-base font-semibold tracking-[-0.01em] outline-none"
        >
          {{ $t('clients.match.title', { n: total }, total) }}
        </component>
        <p class="mt-1 text-detail text-(--app-text-muted) max-md:hidden">
          {{ $t('clients.match.intro') }}
        </p>
        <p class="mt-1 text-detail text-(--app-text-muted) md:hidden">
          {{ $t('clients.match.introPhone') }}
        </p>
      </div>
      <UButton
        v-if="rows.length > 0"
        class="shrink-0 md:hidden"
        color="neutral"
        variant="outline"
        :loading="sending === 'later'"
        :disabled="sending !== null"
        @click="submit('later')"
      >
        {{ $t('clients.match.later') }}
      </UButton>
    </div>

    <EmptyState v-if="rows.length === 0" :title="$t('clients.match.none')" />
    <!-- on a phone (variant B, Matteo 14/11) a switch, and the row opens its sheet -->
    <ListSurface
      v-else
      columns="20px minmax(0,1.3fr) minmax(0,1.3fr) minmax(0,1fr) 30px"
      :head="head"
      :label="$t('clients.match.caption')"
      class="max-md:[&>[data-list-head]]:sr-only"
    >
      <ListRow
        v-for="row in rows"
        :key="row.key"
        class="max-md:grid-cols-[minmax(0,1fr)_auto]"
        :data-match-row="row.key"
      >
        <span role="cell" class="max-md:hidden">
          <UCheckbox
            v-model="row.on"
            :ui="{ root: 'min-h-control items-center' }"
            :aria-label="$t('clients.match.createOf', { name: row.name })"
            @update:model-value="!$event && (row.target = null)"
          />
        </span>
        <span
          role="cell"
          class="flex min-w-0 items-center gap-3 max-md:hidden"
          :class="row.on ? '' : 'opacity-70'"
        >
          <RowAvatar :name="row.name" :src="avatarOf(row)" />
          <UInput
            :id="`match-name-${row.key}`"
            v-model="row.name"
            class="min-w-0 flex-1"
            :aria-label="$t('clients.match.nameOf', { name: handleOf(row.accounts[0]!) })"
            trailing-icon="i-lucide-pencil"
          />
        </span>
        <span role="cell" class="flex min-w-0 flex-wrap items-center gap-x-3 max-md:hidden">
          <span
            v-for="a in row.accounts"
            :key="a.externalId"
            class="inline-flex min-w-0 items-center gap-1"
          >
            <UIcon :name="iconOf(a.platform)" class="size-4 shrink-0" aria-hidden="true" />
            <span class="sr-only">{{ $t(`socialAccounts.platform.${a.platform}`) }}:</span>
            <span class="truncate">{{ handleOf(a) }}</span>
          </span>
        </span>
        <span role="cell" class="max-md:hidden">
          {{
            row.target
              ? $t('clients.match.goesTo', { name: row.target.name })
              : $t(`clients.match.why.${row.why}`)
          }}
        </span>
        <span role="cell" class="flex justify-end max-md:hidden md:-me-2">
          <RowActions :name="row.name" :items="actions(row)" />
        </span>
        <span role="cell" class="min-w-0 md:hidden">
          <button
            type="button"
            class="flex min-h-row w-full min-w-0 items-center gap-3 text-left"
            :aria-label="$t('clients.match.sheet', { name: row.name })"
            @click="sheet = row"
          >
            <RowAvatar :name="row.name" :src="avatarOf(row)" :class="row.on ? '' : 'opacity-50'" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold">{{ row.name }}</span>
              <span class="flex min-w-0 items-center gap-1.5 text-detail text-(--app-text-muted)">
                <UIcon
                  v-for="a in row.accounts"
                  :key="a.externalId"
                  :name="iconOf(a.platform)"
                  class="size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span class="truncate">{{ detailOf(row) }}</span>
              </span>
            </span>
          </button>
        </span>
        <span role="cell" class="md:hidden">
          <USwitch
            v-model="row.on"
            :aria-label="$t('clients.match.createOf', { name: row.name })"
            @update:model-value="!$event && (row.target = null)"
          />
        </span>
      </ListRow>
    </ListSurface>

    <section v-if="revive.length > 0" data-match-revive aria-labelledby="match-revive-title">
      <p id="match-revive-title" ref="reviveTitle" tabindex="-1" class="font-semibold outline-none">
        {{ $t('clients.match.revive', { n: revive.length }, revive.length) }}
      </p>
      <p class="mb-2 text-detail text-(--app-text-muted)">
        {{ $t('clients.match.reviveIntro', revive.length) }}
      </p>
      <ListSurface :label="$t('clients.match.revive', { n: revive.length }, revive.length)">
        <ListRow v-for="r in revive" :key="r.key" :data-match-revive-row="r.key">
          <span class="flex min-w-0 items-center gap-3">
            <RowAvatar :name="r.name" :src="avatarOf(r)" />
            <span class="min-w-0">
              <span class="block truncate font-semibold">{{ r.name }}</span>
              <span class="block truncate text-detail text-(--app-text-muted)">{{
                r.accounts.map(handleOf).join(' · ')
              }}</span>
            </span>
          </span>
          <span
            v-if="r.state === 'done'"
            data-match-revived
            class="text-detail text-(--app-text-muted)"
          >
            {{ $t('clients.match.revived') }}
          </span>
          <UButton
            v-else
            color="neutral"
            variant="outline"
            size="sm"
            :loading="r.state === 'sending'"
            :disabled="sending !== null"
            :aria-label="$t('clients.match.reviveOf', { name: r.name })"
            @click="reactivate(r)"
          >
            {{ $t('clients.match.reviveAction') }}
          </UButton>
        </ListRow>
      </ListSurface>
      <p role="status" class="sr-only">{{ reviveSaid }}</p>
      <p v-if="reviveProblem" role="alert" class="mt-2 text-detail text-(--app-danger)">
        {{ reviveProblem }}
      </p>
    </section>

    <details v-if="already.length > 0" class="group/already" :open="alreadyOpen" data-match-already>
      <summary
        class="-mx-1 mb-2 flex min-h-control w-fit cursor-pointer list-none items-center gap-1.5 rounded-control px-1 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-(--app-focus) [&::-webkit-details-marker]:hidden"
      >
        <UIcon
          name="i-lucide-chevron-right"
          class="size-4 text-(--app-text-muted) transition-transform duration-150 group-open/already:rotate-90 motion-reduce:transition-none"
          aria-hidden="true"
        />
        <span class="max-md:hidden">{{ $t('clients.match.already') }}</span>
        <span class="md:hidden">{{
          $t('clients.match.alreadyCount', { n: already.length }, already.length)
        }}</span>
      </summary>
      <ListSurface :label="$t('clients.match.already')">
        <ListRow v-for="p in already" :key="p.key">
          <span class="flex min-w-0 items-center gap-3">
            <RowAvatar :name="p.name" :src="avatarOf(p)" />
            <span class="min-w-0">
              <span class="block truncate font-semibold">{{ p.name }}</span>
              <span class="block truncate text-detail text-(--app-text-muted)">{{
                p.accounts.map(handleOf).join(' · ')
              }}</span>
            </span>
          </span>
        </ListRow>
      </ListSurface>
    </details>

    <section v-if="blocked.length > 0" :aria-label="$t('clients.match.blocked')">
      <p class="mb-2 font-semibold">{{ $t('clients.match.blocked') }}</p>
      <ListSurface :label="$t('clients.match.blocked')">
        <ListRow v-for="a in blocked" :key="`${a.platform}:${a.externalId}`">
          <span class="truncate font-semibold">{{ handleOf(a) }}</span>
          <span
            class="text-detail"
            :class="
              a.state === 'not_importable' ? 'text-(--app-danger)' : 'text-(--app-text-muted)'
            "
            >{{ $t(`addAccount.state.${a.state}`) }}</span
          >
        </ListRow>
      </ListSurface>
    </section>

    <p v-if="problem" role="alert" class="text-detail text-(--app-danger)">{{ problem }}</p>

    <div
      v-if="rows.length > 0"
      class="flex items-center justify-between gap-3 rounded-card border border-(--app-border) bg-(--app-surface) px-4 py-3 max-md:fixed max-md:inset-x-0 max-md:bottom-[calc(60px+var(--safe-bottom))] max-md:z-10 max-md:flex-col max-md:items-stretch max-md:gap-1 max-md:rounded-none max-md:border-x-0 max-md:border-b-0 max-md:py-2.5"
    >
      <UButton
        class="max-md:hidden"
        color="neutral"
        variant="outline"
        :loading="sending === 'later'"
        :disabled="sending !== null"
        @click="submit('later')"
      >
        {{ $t('clients.match.later') }}
      </UButton>
      <span class="flex items-center gap-3 max-md:flex-col max-md:items-stretch max-md:gap-1">
        <span
          v-if="restText"
          class="text-detail text-(--app-text-muted) max-md:order-2 max-md:text-center"
          >{{ restText }}</span
        >
        <UButton
          class="justify-center"
          :loading="sending === 'create'"
          :disabled="sending !== null"
          @click="submit('create')"
        >
          {{ createLabel }}
        </UButton>
      </span>
    </div>
    <div v-if="rows.length > 0" class="h-28 md:hidden" aria-hidden="true" />

    <UDrawer v-model:open="sheetOpen" :title="sheetTitle" :content="{ 'aria-label': sheetTitle }">
      <template #body>
        <div v-if="sheet" class="space-y-4">
          <div class="flex items-center gap-3">
            <RowAvatar :name="sheet.name" :src="avatarOf(sheet)" />
            <span class="flex flex-wrap gap-x-3 text-detail text-(--app-text-muted)">
              <span
                v-for="a in sheet.accounts"
                :key="a.externalId"
                class="inline-flex items-center gap-1"
              >
                <UIcon :name="iconOf(a.platform)" class="size-4" aria-hidden="true" />
                <span class="sr-only">{{ $t(`socialAccounts.platform.${a.platform}`) }}:</span>
                {{ handleOf(a) }}
              </span>
            </span>
          </div>
          <UFormField :label="$t('clients.match.column.client')" name="sheet-name">
            <UInput v-model="sheet.name" class="w-full" />
          </UFormField>
          <div class="divide-y divide-(--app-border) border-y border-(--app-border)">
            <button
              type="button"
              class="flex min-h-13 w-full items-center gap-3 text-left text-body disabled:opacity-50"
              :disabled="rows.length < 2"
              @click="fromSheet('merge')"
            >
              <UIcon
                name="i-lucide-link"
                class="size-5 text-(--app-text-muted)"
                aria-hidden="true"
              />
              {{ $t('clients.match.mergePhone') }}
              <UIcon
                name="i-lucide-chevron-right"
                class="ml-auto size-5 text-(--app-text-muted)"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              class="flex min-h-13 w-full items-center gap-3 text-left text-body"
              @click="fromSheet('existing')"
            >
              <UIcon
                name="i-lucide-briefcase"
                class="size-5 text-(--app-text-muted)"
                aria-hidden="true"
              />
              {{ $t('clients.match.existing') }}
              <UIcon
                name="i-lucide-chevron-right"
                class="ml-auto size-5 text-(--app-text-muted)"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              class="flex min-h-13 w-full items-center gap-3 text-left text-body"
              @click="fromSheet('toggle')"
            >
              <UIcon
                :name="sheet.on ? 'i-lucide-circle-minus' : 'i-lucide-circle-plus'"
                class="size-5"
                aria-hidden="true"
              />
              {{ sheet.on ? $t('clients.match.notAClient') : $t('clients.match.makeClient') }}
            </button>
          </div>
          <UButton
            class="w-full justify-center"
            color="neutral"
            variant="outline"
            @click="sheet = null"
          >
            {{ $t('clients.match.done') }}
          </UButton>
        </div>
      </template>
    </UDrawer>

    <UModal
      v-model:open="mergeOpen"
      :title="$t('clients.match.mergeTitle', { name: merging?.name ?? '' })"
      :description="$t('clients.match.mergeHelp')"
    >
      <template #body>
        <ul class="divide-y divide-(--app-border) rounded-card border border-(--app-border)">
          <li v-for="other in rows.filter((r) => r !== merging)" :key="other.key">
            <button
              type="button"
              class="flex min-h-14 w-full items-center gap-3 px-4 text-left"
              @click="mergeWith(other)"
            >
              <RowAvatar :name="other.name" :src="avatarOf(other)" />
              <span class="min-w-0">
                <span class="block truncate font-semibold">{{ other.name }}</span>
                <span class="block truncate text-detail text-(--app-text-muted)">{{
                  other.accounts.map(handleOf).join(' · ')
                }}</span>
              </span>
            </button>
          </li>
        </ul>
      </template>
    </UModal>

    <UModal
      v-model:open="placeOpen"
      :title="$t('clients.match.existingTitle', { name: placing?.name ?? '' })"
    >
      <template #body>
        <p v-if="activeClients.length === 0" class="text-detail text-(--app-text-muted)">
          {{ $t('clients.match.existingNone') }}
        </p>
        <ul v-else class="divide-y divide-(--app-border) rounded-card border border-(--app-border)">
          <li v-for="w in activeClients" :key="w.id">
            <button
              type="button"
              class="flex min-h-14 w-full items-center gap-3 px-4 text-left font-semibold"
              @click="placeIn(w)"
            >
              <RowAvatar :name="w.name" :src="w.photoUrl ?? null" />
              {{ w.name }}
            </button>
          </li>
        </ul>
      </template>
    </UModal>
  </section>
</template>
