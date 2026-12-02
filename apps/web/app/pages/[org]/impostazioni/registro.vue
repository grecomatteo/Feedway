<script setup lang="ts">
definePageMeta({ layout: 'agency' })

/**
 * Registro attività inside Impostazioni (screen 26): who did what and when, on which client. The
 * filter groups the actions of what is loaded (the server filters one action at a time), the
 * search reads the same rows; «Mostra altre» loads the next ones. The rows are grouped by day
 * («Oggi», «Ieri», «lun 16 nov»), each with its hour (review 1/12).
 */

interface AuditItem {
  id: string
  authorName: string
  action: string
  source: 'panel' | 'api' | 'mcp' | 'system'
  workspaceId: string | null
  createdAt: string
  entity: string | null
  data: Record<string, unknown> | null
}

const org = useOrganization()
const route = useRoute()
const { t, te } = useI18n()
const { call } = useApi()
const { data: spaces } = useWorkspaces()

useHead({ title: () => t('audit.title') })
if (!org.may.value.viewAudit) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

// the context switcher filters the log by workspace
const workspaceId = computed(() => {
  const asked = route.query['spazio']
  return typeof asked === 'string'
    ? (spaces.value?.items.find((w) => w.slug === asked)?.id ?? null)
    : null
})
const items = ref<AuditItem[]>([])
const cursor = ref<string | null>(null)
const loading = ref(false)
const loaded = ref(false)
const problem = ref<string | null>(null)

async function load(more = false) {
  loading.value = true
  problem.value = null
  try {
    const query = new URLSearchParams({ limit: '50' })
    if (workspaceId.value) query.set('workspaceId', workspaceId.value)
    if (more && cursor.value) query.set('cursor', cursor.value)
    const r = await call<{ items: AuditItem[]; nextCursor: string | null }>(
      'GET',
      `${org.api('/audit-log')}?${query.toString()}`,
    )
    items.value = more ? [...items.value, ...r.items] : r.items
    cursor.value = r.nextCursor
    loaded.value = true
  } catch (e) {
    // the server's words ask for a code the page does not show (D, state 3)
    problem.value = t('audit.loadError')
  } finally {
    loading.value = false
  }
}
onMounted(() => load())
watch(workspaceId, () => load())

/** «ha programmato un post per ven 20 nov, 8:00» (screen 26, B9) */
const actionLabel = (item: AuditItem) =>
  auditLine(item, {
    t: (key, values) => t(key, values ?? {}),
    has: (key) => te(key),
    when: (at) => formatShort(at),
  })

/** What an agent did in the person's name gets the agents' icon (spec agenti e MCP §5) */
const viaOf = (item: AuditItem) => {
  const via = item.source === 'mcp' ? item.data?.['via'] : undefined
  return typeof via === 'string' ? via : null
}

type Kind = 'all' | 'posts' | 'people' | 'connections'
const KINDS: Record<Exclude<Kind, 'all'>, RegExp> = {
  posts: /^(post|media)\./,
  people: /^(user|auth|session|member)\./,
  connections: /^(connection|accounts?|integration)\./,
}
const kind = ref<Kind>('all')
const query = ref('')
const kinds = computed(() =>
  (['all', 'posts', 'people', 'connections'] as const).map((value) => ({
    value,
    label: t(`audit.kinds.${value}`),
  })),
)
const clientOf = (item: AuditItem) =>
  item.workspaceId
    ? (spaces.value?.items.find((w) => w.id === item.workspaceId)?.name ?? null)
    : null
const shown = computed(() => {
  const q = query.value.trim().toLocaleLowerCase('it')
  return items.value.filter((item) => {
    if (kind.value !== 'all' && !KINDS[kind.value].test(item.action)) return false
    if (q === '') return true
    return [item.authorName, actionLabel(item), clientOf(item) ?? ''].some((x) =>
      x.toLocaleLowerCase('it').includes(q),
    )
  })
})
/** The rows by day, in the order they come (newest first). */
const days = computed(() => {
  const list: { day: string; items: AuditItem[] }[] = []
  for (const item of shown.value) {
    const day = formatRelative(item.createdAt, { time: false })
    const last = list.at(-1)
    if (last?.day === day) last.items.push(item)
    else list.push({ day, items: [item] })
  }
  return list
})
const dayTitle = (day: string) => day.charAt(0).toLocaleUpperCase('it') + day.slice(1)
const head = computed(() => [
  t('audit.col.when'),
  t('audit.col.who'),
  t('audit.col.what'),
  t('audit.col.client'),
])
</script>

<template>
  <SettingsShell wide :data-ready="loaded || undefined">
    <div>
      <Toolbar>
        <SegmentedFilter v-model="kind" :label="$t('audit.show')" :options="kinds" />
        <SearchField v-model="query" :label="$t('audit.search')" />
      </Toolbar>
      <TableSkeleton
        v-if="!loaded && !problem"
        :label="$t('account.loading')"
        :columns="head"
        :rows="5"
      />
      <LoadFailed v-else-if="problem && !loaded" :text="problem" @retry="load()" />
      <p
        v-else-if="shown.length === 0"
        class="flex min-h-row items-center rounded-card border border-(--app-border) bg-(--app-surface) px-4 text-(--app-text-muted)"
      >
        {{ items.length === 0 ? $t('audit.empty') : $t('audit.noMatch') }}
      </p>
      <!-- under 1280 px (a phone, or a computer with the side bars) one line per entry: four
           columns there squeeze «Cosa» to a word per line (prova 0.16.0, nota 13) -->
      <div v-else class="grid gap-5">
        <!-- the days are h3 under this heading: the titles go in order (h1, h2, h3) -->
        <h2 class="sr-only">{{ $t('audit.byDay') }}</h2>
        <section
          v-for="(group, g) in days"
          :key="group.day"
          :aria-label="dayTitle(group.day)"
          data-audit-day
        >
          <h3 class="mb-2 text-detail font-semibold text-(--app-text-muted)">
            {{ dayTitle(group.day) }}
          </h3>
          <ListSurface
            columns="120px 150px minmax(0,1fr) 150px"
            :head="head"
            :label="`${$t('audit.title')} · ${dayTitle(group.day)}`"
            :class="
              g === 0 ? 'max-xl:[&>[data-list-head]]:sr-only' : '[&>[data-list-head]]:sr-only'
            "
          >
            <ListRow
              v-for="item in group.items"
              :key="item.id"
              class="max-xl:grid-cols-1 max-xl:py-2.5"
              data-audit-row
            >
              <span role="cell" class="text-(--app-text-muted) max-xl:hidden">
                <time :datetime="item.createdAt">{{ formatTime(item.createdAt) }}</time>
              </span>
              <span role="cell" class="flex min-w-0 items-center gap-1.5 max-xl:hidden">
                <span class="truncate font-medium">{{ item.authorName }}</span>
                <AgentMark v-if="viaOf(item)" :via="viaOf(item) ?? ''" />
              </span>
              <span role="cell" class="min-w-0">
                <span
                  ><span class="font-semibold xl:hidden"
                    >{{ item.authorName
                    }}<AgentMark
                      v-if="viaOf(item)"
                      :via="viaOf(item) ?? ''"
                      class="ms-1 align-[-0.125rem]"
                    />{{ ' ' }}</span
                  >{{ actionLabel(item) }}</span
                >
                <span class="block text-detail text-(--app-text-muted) xl:hidden"
                  >{{ formatTime(item.createdAt)
                  }}<template v-if="clientOf(item)"> · {{ clientOf(item) }}</template></span
                >
              </span>
              <span role="cell" class="truncate text-(--app-text-muted) max-xl:hidden">{{
                clientOf(item) ?? '—'
              }}</span>
            </ListRow>
          </ListSurface>
        </section>
      </div>
      <!-- outside the list: a filter that finds nothing among the rows loaded can find older ones -->
      <template v-if="loaded">
        <p v-if="problem" role="alert" class="mt-3 text-(--app-danger)">{{ problem }}</p>
        <div v-if="cursor" class="mt-3">
          <UButton color="neutral" variant="outline" :loading="loading" @click="load(true)">
            {{ $t('audit.more') }}
          </UButton>
        </div>
      </template>
    </div>
  </SettingsShell>
</template>
