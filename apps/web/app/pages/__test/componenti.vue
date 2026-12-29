<script setup lang="ts">
import type { StatusTone } from '~/components/StatusDot.vue'

/**
 * Trial page of the shared list components (plan 04, Task 5a), only for the automated tests:
 * the server answers 404 outside them (server/middleware/07.test-pages.ts). Fixed data, no API.
 */
useHead({ title: 'Componenti' })

interface Client {
  id: string
  name: string
  profiles: string
  people: number
  status: { tone: StatusTone; label: string } | null
  archived: boolean
}

const clients: Client[] = [
  {
    id: 'c1',
    name: 'Forno Luce',
    profiles: '@fornoluce +1',
    people: 3,
    status: null,
    archived: false,
  },
  {
    id: 'c2',
    name: 'Pizzeria Da Gino',
    profiles: '@dagino +1',
    people: 1,
    status: { tone: 'warning', label: 'Da ricollegare' },
    archived: false,
  },
  {
    id: 'c3',
    name: 'Studio Riva',
    profiles: '@studioriva',
    people: 2,
    status: { tone: 'danger', label: 'Con problema' },
    archived: false,
  },
  { id: 'c4', name: 'Cantina Monteverde', profiles: '', people: 2, status: null, archived: true },
]

const filter = ref<'active' | 'archived'>('active')
const query = ref('')
const loading = ref(false)
const lastAction = ref('')
// the tests start once Vue runs the page: before that, the menus do not open
const ready = useHydrated()

const visible = computed(() =>
  clients.filter(
    (c) =>
      c.archived === (filter.value === 'archived') &&
      c.name.toLowerCase().includes(query.value.trim().toLowerCase()),
  ),
)
const options = computed(() => [
  { value: 'active' as const, label: 'Attivi', count: clients.filter((c) => !c.archived).length },
  {
    value: 'archived' as const,
    label: 'Archiviati',
    count: clients.filter((c) => c.archived).length,
  },
])
const head = [
  'Cliente',
  'Profili',
  'Collegamento',
  'Persone',
  { label: 'Azioni', hidden: true as const },
]
const actions = (c: Client) => [
  {
    label: 'Apri',
    icon: 'i-lucide-arrow-right',
    onSelect: () => (lastAction.value = `Apri ${c.name}`),
  },
  {
    label: 'Rinomina',
    icon: 'i-lucide-pencil',
    onSelect: () => (lastAction.value = `Rinomina ${c.name}`),
  },
  {
    label: 'Archivia',
    icon: 'i-lucide-archive',
    onSelect: () => (lastAction.value = `Archivia ${c.name}`),
  },
]
const tones: { tone: StatusTone; label: string }[] = [
  { tone: 'neutral', label: 'Funziona' },
  { tone: 'success', label: 'Confermato' },
  { tone: 'info', label: 'Programmato' },
  { tone: 'warning', label: 'Da ricollegare' },
  { tone: 'danger', label: 'Con problema' },
]
</script>

<template>
  <div class="space-y-8" :data-ready="ready || undefined">
    <PageHeader title="Clienti">
      <template #summary>
        3 clienti.
        <NuxtLink to="#c2" class="underline underline-offset-3">Pizzeria Da Gino</NuxtLink>
        ha un profilo da ricollegare.
      </template>
      <template #actions>
        <UButton icon="i-lucide-plus" aria-label="Nuovo cliente">
          <span class="max-md:hidden">Nuovo cliente</span>
        </UButton>
      </template>
    </PageHeader>

    <section aria-label="Tabella" class="space-y-4">
      <div class="flex flex-col gap-3 md:flex-row md:items-center">
        <SegmentedFilter v-model="filter" label="Mostra" :options="options" class="self-start" />
        <SearchField v-model="query" label="Cerca un cliente o un profilo" />
        <UButton color="neutral" variant="outline" @click="loading = !loading">
          {{ loading ? 'Mostra i dati' : 'Mostra il caricamento' }}
        </UButton>
      </div>
      <TableSkeleton
        v-if="loading"
        label="Caricamento dei clienti"
        :columns="['Cliente', 'Profili', 'Collegamento', 'Persone']"
      />
      <ListSurface
        v-else
        columns="minmax(0,1.4fr) minmax(0,1fr) 150px 72px 30px"
        :head="head"
        label="Clienti"
        class="max-md:[&>[data-list-head]]:sr-only"
      >
        <ListRow
          v-for="row in visible"
          :key="row.id"
          class="max-md:grid-cols-[minmax(0,1fr)_auto] max-md:py-2"
        >
          <span role="cell" class="flex min-w-0 items-center gap-3">
            <RowAvatar :name="row.name" />
            <span class="min-w-0">
              <NuxtLink :to="`#${row.id}`" class="block truncate font-semibold hover:underline">{{
                row.name
              }}</NuxtLink>
              <StatusDot
                v-if="row.status"
                :tone="row.status.tone"
                :label="row.status.label"
                class="text-detail md:hidden"
              />
              <span v-else class="block truncate text-detail text-(--app-text-muted) md:hidden">{{
                row.profiles || 'Nessun profilo'
              }}</span>
            </span>
          </span>
          <span role="cell" class="truncate max-md:hidden">{{
            row.profiles || 'Nessun profilo'
          }}</span>
          <span role="cell" class="max-md:hidden">
            <StatusDot v-if="row.status" :tone="row.status.tone" :label="row.status.label" />
          </span>
          <span role="cell" class="tabular-nums max-md:hidden">{{ row.people }}</span>
          <span role="cell" class="flex justify-end md:-me-2">
            <RowActions :name="row.name" :items="actions(row)" />
          </span>
        </ListRow>
      </ListSurface>
      <p role="status" class="text-detail">{{ lastAction }}</p>
    </section>

    <section aria-label="Elenco" class="space-y-4">
      <ListSurface label="Profili">
        <ListRow>
          <span class="min-w-0">
            <span class="block truncate font-semibold">@fornoluce</span>
            <span class="block truncate text-detail text-(--app-text-muted)"
              >Instagram · sincronizzato 12 min fa</span
            >
          </span>
          <RowActions name="@fornoluce" :items="actions(clients[0]!)" />
        </ListRow>
        <ListRow columns="minmax(0, 1fr) auto auto">
          <span class="min-w-0">
            <span class="block truncate font-semibold">Pizzeria Da Gino</span>
            <span class="block truncate text-detail text-(--app-text-muted)">Pagina</span>
          </span>
          <StatusDot tone="warning" label="Da ricollegare" />
          <UButton color="neutral" variant="outline" size="sm">Ricollega</UButton>
        </ListRow>
      </ListSurface>
      <ListSkeleton label="Caricamento dei profili" :rows="2" />
    </section>

    <section aria-label="Stati" class="flex flex-wrap gap-4">
      <StatusDot v-for="s in tones" :key="s.tone" :tone="s.tone" :label="s.label" />
    </section>
  </div>
</template>
