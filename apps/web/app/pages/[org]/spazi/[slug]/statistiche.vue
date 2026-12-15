<script setup lang="ts">
import type {
  ClientInsights,
  InsightsAccount,
  InsightsSettings,
  InsightsTopPost,
} from '@app/contracts'
import {
  changeLabel,
  compact,
  full,
  signed,
  trendOf,
  type ChangeOf,
  type Series,
} from '#shared/charts'
import { DIALOG_UI } from '~/utils/dialog-ui'

/**
 * «Statistiche», a tab of the client's page (plan 12b, Task S3; tavole S0 01–12): the numbers
 * Feedway keeps of the client's Instagram and Facebook accounts in a period, with the change
 * against the period just before, the charts, the best posts and the export (PDF and CSV). On
 * «Tutti» only what adds up across accounts (scelta 3). Who sees the client sees them; the
 * export's choices and note are remembered for Manager and Publisher, the client's link is a
 * choice of who manages the links.
 */
definePageMeta({ layout: 'agency' })

type PeriodKind =
  'last_7' | 'last_28' | 'last_90' | 'this_month' | 'last_month' | 'this_year' | 'custom'
type Section = InsightsSettings['report']['sections'][number]
type Order = 'interactions' | 'views' | 'reach'

const org = useOrganization()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { call, failure } = useApi()
const flash = useFlash()
const { client } = useClientPage()

useHead({
  title: () =>
    client.value ? t('insights.titleOf', { name: client.value.name }) : t('insights.title'),
})

const q = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : '')
const PERIODS: PeriodKind[] = [
  'last_7',
  'last_28',
  'last_90',
  'this_month',
  'last_month',
  'this_year',
  'custom',
]
const DAY = /^\d{4}-\d{2}-\d{2}$/
const period = computed<PeriodKind>(() => {
  const p = q('periodo') as PeriodKind
  if (p === 'custom') return DAY.test(q('da')) && DAY.test(q('a')) ? 'custom' : 'last_28'
  return PERIODS.includes(p) ? p : 'last_28'
})
const who = computed(() => q('account') || 'tutti')
const order = ref<Order>('interactions')

function go(query: Record<string, string | undefined>) {
  void router.replace({ query: { ...route.query, ...query } })
}

const clientId = computed(() => client.value?.id ?? null)
const base = computed(() => org.api(`/workspaces/${encodeURIComponent(clientId.value ?? '')}`))
const periodQuery = computed(() =>
  period.value === 'custom'
    ? { period: 'custom', from: q('da'), to: q('a') }
    : { period: period.value },
)
const { data, status, refresh, error } = useFetch<ClientInsights>(() => `${base.value}/insights`, {
  key: () =>
    `insights-${org.slug.value}-${clientId.value ?? ''}-${JSON.stringify(periodQuery.value)}-${who.value}-${order.value}`,
  query: computed(() => ({
    ...periodQuery.value,
    ...(who.value === 'tutti' ? {} : { accounts: who.value }),
    order: order.value,
  })),
  server: false,
  lazy: true,
  immediate: false,
  watch: false,
})
watch(
  [clientId, periodQuery, who, order],
  ([id]) => {
    if (id) void refresh()
  },
  { immediate: true },
)
// all the client's accounts, also when the page opens on one of them (review of the 0.19.0,
// 2.1.6: opened from its address the page had no choice of profiles and no export)
const known = ref<ClientInsights['profiles']>([])
watch(data, (d) => {
  if (d) known.value = d.profiles
})

const accounts = computed(() => data.value?.accounts ?? [])
const one = computed<InsightsAccount | null>(() =>
  who.value === 'tutti' ? null : (accounts.value[0] ?? null),
)
const nameOf = (a: Pick<InsightsAccount, 'platform' | 'name' | 'username'>) =>
  a.platform === 'instagram' && a.username ? `@${a.username}` : a.name
const iconOf = (p: 'instagram' | 'facebook') =>
  p === 'instagram' ? 'i-lucide-instagram' : 'i-lucide-facebook'
const profiles = computed(() => [
  { value: 'tutti', label: t('insights.all') },
  ...known.value.map((a) => ({ value: a.id, label: nameOf(a), icon: iconOf(a.platform) })),
])
const whoModel = computed({
  get: () => who.value,
  set: (v: string) => go({ account: v === 'tutti' ? undefined : v }),
})

// ---- the dates
const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const fmt = (day: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('it-IT', { ...opts, timeZone: 'UTC' }).format(utc(day))
const short = (day: string) => fmt(day, { day: 'numeric', month: 'short' })
const long = (day: string) => fmt(day, { day: 'numeric', month: 'long', year: 'numeric' })
const span = (s: { from: string; to: string }) => `${short(s.from)} – ${short(s.to)}`
const days = computed(() => {
  const s = data.value?.period
  return s ? Math.round((utc(s.to).getTime() - utc(s.from).getTime()) / 86_400_000) + 1 : 0
})
const periodLabel = computed(() =>
  period.value === 'custom' && data.value
    ? span(data.value.period)
    : t(`insights.periods.${period.value}`),
)

const lastMonthName = computed(() => {
  const today = data.value?.today
  if (!today) return t('insights.periods.last_month')
  const d = utc(`${today.slice(0, 7)}-01`)
  d.setUTCMonth(d.getUTCMonth() - 1)
  const name = fmt(d.toISOString().slice(0, 10), { month: 'long', year: 'numeric' })
  return name.charAt(0).toUpperCase() + name.slice(1)
})
const periodItems = computed(() => {
  const item = (kind: PeriodKind, label = t(`insights.periods.${kind}`)) => ({
    label,
    icon: period.value === kind ? 'i-lucide-check' : undefined,
    onSelect: () =>
      go({ periodo: kind === 'last_28' ? undefined : kind, da: undefined, a: undefined }),
  })
  return [
    [item('last_7'), item('last_28'), item('last_90')],
    [item('this_month'), item('last_month', lastMonthName.value), item('this_year')],
    [
      {
        label: t('insights.periods.custom'),
        icon: 'i-lucide-calendar-range',
        onSelect: openRange,
      },
    ],
  ]
})

// ---- «Da… a…»
const rangeOpen = ref(false)
const from = ref('')
const to = ref('')
function openRange() {
  from.value = data.value?.period.from ?? ''
  to.value = data.value?.period.to ?? ''
  rangeOpen.value = true
}
const rangeProblem = computed(() =>
  !DAY.test(from.value) || !DAY.test(to.value)
    ? null
    : from.value > to.value
      ? t('insights.rangeReversed')
      : null,
)
function showRange() {
  if (!DAY.test(from.value) || !DAY.test(to.value) || rangeProblem.value) return
  rangeOpen.value = false
  go({ periodo: 'custom', da: from.value, a: to.value })
}

// ---- the tiles
interface Tile {
  key: string
  label: string
  value: number | null
  change: ChangeOf | null
}
const tiles = computed<Tile[]>(() => {
  const d = data.value
  if (!d) return []
  if (one.value) {
    const n = one.value.summary.numbers
    const s = one.value.summary
    const keys =
      one.value.platform === 'instagram'
        ? (['followers', 'views', 'reach', 'interactions', 'profileVisits', 'contactTaps'] as const)
        : (['followers', 'views', 'reach', 'interactions'] as const)
    const list: Tile[] = keys.map((k) => ({
      key: k,
      label: t(`insights.tiles.${k}`),
      value: n[k].value,
      change: n[k].change,
    }))
    if (one.value.platform === 'facebook')
      list.push({ key: 'posts', label: t('insights.tiles.posts'), ...s.posts })
    return list
  }
  return [
    { key: 'followers', label: t('insights.tiles.followers'), ...d.all.followers },
    { key: 'interactions', label: t('insights.tiles.interactions'), ...d.all.interactions },
    { key: 'posts', label: t('insights.tiles.posts'), ...d.all.posts },
  ]
})
const changeText = (c: Tile['change']) => (c ? changeLabel(c) : '')
const trend = (c: Tile['change']) => (c ? trendOf(c) : null)
/** The day the sums start from, when the period starts before it (the history still arriving). */
const partialFrom = computed(() =>
  one.value ? one.value.summary.partialFrom : (data.value?.all.partialFrom ?? null),
)
const allArriving = computed(
  () => accounts.value.length > 0 && accounts.value.every((a) => a.status === 'arriving'),
)
/** The notes under the tiles, as one paragraph of sentences. */
const tilesNote = computed(() => {
  const d = data.value
  if (!d) return ''
  const parts: string[] = []
  if (!allArriving.value)
    parts.push(
      days.value === 1
        ? t('insights.compareOne', { range: span(d.previous) })
        : t('insights.compare', { days: days.value, range: span(d.previous) }),
    )
  if (!one.value && accounts.value.length > 1) parts.push(t('insights.notSummed'))
  if (one.value?.fewFollowers) parts.push(t('insights.fewFollowers'))
  // what Instagram's numbers count (points 15 and 16 of the 0.20.0 test)
  const instagram = one.value
    ? one.value.platform === 'instagram'
    : accounts.value.some((a) => a.platform === 'instagram')
  if (instagram) parts.push(t('insights.instagramViews'))
  if (one.value?.platform === 'instagram') parts.push(t('insights.contactTaps'))
  if (d.platformDays && (!one.value || one.value.platform === 'facebook'))
    parts.push(t('insights.platformDays'))
  return parts.join(' ')
})
const permissionMissing = computed(() => one.value?.status === 'permission_missing')
const usableProfiles = computed(() => known.value.filter((a) => !a.permissionMissing))
// who may give Meta's permission again: Owner and Admin (Integrazioni → Meta)
const isOwner = computed(() => org.role.value === 'owner' || org.role.value === 'admin')

// ---- «Aggiorna»
const now = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
onMounted(() => (ticker = setInterval(() => (now.value = Date.now()), 15_000)))
onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker)
})
const localRefreshAfter = ref<string | null>(null)
const refreshAfter = computed(() => {
  const all = [localRefreshAfter.value, ...accounts.value.map((a) => a.refreshAfter)].filter(
    (v): v is string => v !== null && Date.parse(v) > now.value,
  )
  return all.sort().at(-1) ?? null
})
const readAt = computed(() => {
  const list = accounts.value.map((a) => a.readAt).filter((v): v is string => v !== null)
  return list.sort().at(-1) ?? null
})
// a round that failed after the last good reading: said, so old numbers do not look fresh
const failedAt = computed(() => {
  const list = accounts.value.map((a) => a.failedAt).filter((v): v is string => v !== null)
  const last = list.sort().at(-1) ?? null
  return last !== null && (readAt.value === null || last > readAt.value) ? last : null
})
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: data.value?.timeZone ?? 'Europe/Rome',
  }).format(new Date(iso))
const whenText = (iso: string) => {
  const zone = data.value?.timeZone ?? 'Europe/Rome'
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(iso))
  return day === data.value?.today
    ? t('insights.when.today', { time: timeOf(iso) })
    : t('insights.when.on', { day: short(day), time: timeOf(iso) })
}
const refreshing = ref(false)
const refreshNote = ref<string | null>(null)
// the reads after «Aggiorna», stopped when the page goes
const timers: ReturnType<typeof setTimeout>[] = []
onBeforeUnmount(() => timers.forEach(clearTimeout))

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    timers.push(setTimeout(resolve, ms))
  })
let unmounted = false
onBeforeUnmount(() => (unmounted = true))
/**
 * After «Aggiorna», the numbers again until the round asked has ended (a reading or a failure
 * newer than before), at most for 3 minutes: the round waits its turn in the queue (review of
 * the 0.19.0, 2.3.6: the new numbers came only on reloading the page).
 */
async function readUntilNew(before: string | null, failedBefore: string | null) {
  for (const ms of [5_000, 10_000, 15_000, 20_000, 30_000, 45_000, 60_000]) {
    await wait(ms)
    if (unmounted) return
    await refresh()
    if (readAt.value !== before || failedAt.value !== failedBefore) break
  }
  // read or not (a past period the round does not read again), the note does not stay
  refreshNote.value = null
}

async function refreshNow() {
  if (!clientId.value || refreshAfter.value || refreshing.value) return
  refreshing.value = true
  refreshNote.value = null
  try {
    const r = await call<{ status: 'queued' | 'busy'; refreshAfter: string | null }>(
      'POST',
      `${base.value}/insights/refresh`,
    )
    if (r.status === 'busy') refreshNote.value = t('insights.busy')
    else {
      localRefreshAfter.value = r.refreshAfter
      refreshNote.value = t('insights.refreshing')
      void readUntilNew(readAt.value, failedAt.value)
    }
  } catch (e) {
    const f = failure(e)
    if (f.status === 429 && f.retryAfter)
      localRefreshAfter.value = new Date(Date.now() + f.retryAfter * 1000).toISOString()
    else refreshNote.value = f.message
  } finally {
    refreshing.value = false
  }
}

// ---- the charts
const labels = computed(
  () => (one.value ?? accounts.value[0])?.summary.series.days.map(short) ?? [],
)
const fullLabels = computed(
  () => (one.value ?? accounts.value[0])?.summary.series.days.map(long) ?? [],
)
const gained = (values: (number | null)[]) => {
  const first = values.find((v) => v !== null) ?? null
  return values.map((v) => (v === null || first === null ? null : v - first))
}
const followersSeries = computed<Series[]>(() => {
  if (one.value)
    return [
      { name: t('insights.tiles.followers'), values: one.value.summary.series.followers, slot: 1 },
    ]
  // «Tutti»: the followers gained from the first day, two accounts at most on one chart
  return accounts.value
    .filter((a) => a.status !== 'permission_missing')
    .slice(0, 2)
    .map((a, i) => ({
      name: nameOf(a),
      values: gained(a.summary.series.followers),
      slot: (i + 1) as 1 | 2,
    }))
})
const viewsSeries = computed<Series[]>(() =>
  one.value
    ? [
        { name: t('insights.tiles.views'), values: one.value.summary.series.views, slot: 1 },
        { name: t('insights.tiles.reach'), values: one.value.summary.series.reach, slot: 2 },
      ]
    : [],
)
const hasSeries = (s: Series[]) => s.some((x) => x.values.some((v) => v !== null))
const followersRange = computed(() => {
  const s = one.value?.summary
  if (!s || s.numbers.followers.value === null || s.followersFrom === null) return null
  return t('insights.followersRange', {
    from: full(s.followersFrom),
    to: full(s.numbers.followers.value),
    days: days.value,
  })
})

// ---- interactions by kind
const interactionRows = computed(() => {
  const a = one.value
  if (!a) return []
  const rows = (['likes', 'comments', 'shares', 'saves'] as const)
    .map((k) => ({
      key: k,
      label:
        k === 'likes' && a.platform === 'facebook'
          ? t('insights.interactions.reactions')
          : t(`insights.interactions.${k}`),
      value: a.summary.interactions[k].value,
      change: a.summary.interactions[k].change,
    }))
    .filter((r): r is typeof r & { value: number } => r.value !== null)
  const max = Math.max(1, ...rows.map((r) => r.value))
  return rows.map((r) => ({ ...r, width: `${(r.value / max) * 82}%` }))
})
const TYPE_ICONS: Record<string, string> = {
  reel: 'i-lucide-clapperboard',
  carousel: 'i-lucide-gallery-horizontal-end',
  image: 'i-lucide-image',
  video: 'i-lucide-video',
  story: 'i-lucide-circle-dashed',
  post: 'i-lucide-file-text',
}

// ---- the best posts
const orderItems = computed(() =>
  (['interactions', 'views', 'reach'] as const).map((o) => ({
    label: t(`insights.order.${o}`),
    icon: order.value === o ? 'i-lucide-check' : undefined,
    onSelect: () => (order.value = o),
  })),
)
const thumbOf = (p: InsightsTopPost) =>
  p.thumbnail ? `${base.value}/insights/posts/${encodeURIComponent(p.id)}/thumbnail` : null
const accountOf = (id: string) => accounts.value.find((a) => a.id === id) ?? null
const postWhen = (p: InsightsTopPost) =>
  p.publishedAt
    ? new Intl.DateTimeFormat('it-IT', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: data.value?.timeZone ?? 'Europe/Rome',
      }).format(new Date(p.publishedAt))
    : ''
const postTitle = (p: InsightsTopPost) =>
  p.title ?? t('insights.untitled', { kind: t(`insights.types.${p.kind}`), day: postWhen(p) })
const postLink = (p: InsightsTopPost) =>
  p.postId && client.value
    ? org.to(`/spazi/${encodeURIComponent(client.value.slug)}/post/${encodeURIComponent(p.postId)}`)
    : null
const num = (v: number | undefined) => (v === undefined ? '—' : full(v))

// ---- export and link
const settings = ref<InsightsSettings | null>(null)
let settingsAsked = 0
async function loadSettings() {
  if (!clientId.value) return
  const asked = ++settingsAsked
  try {
    const read = await call<InsightsSettings>('GET', `${base.value}/insights/settings`)
    if (asked === settingsAsked) settings.value = read
  } catch {
    if (asked === settingsAsked) settings.value = null
  }
}
// only in the browser, and only the last answer counts (review of the 0.19.0, 2.1.6: a 401 of
// the server's render, without the cookies, stayed over the browser's answer)
onMounted(() => {
  watch(clientId, () => void loadSettings(), { immediate: true })
})

const SECTIONS: Section[] = ['numbers', 'followers', 'views', 'interactions', 'types', 'best']
const exportOpen = ref(false)
const exportAccounts = ref<string[]>([])
const exportSections = ref<Section[]>([])
const note = ref('')
const exportProblem = ref<string | null>(null)
function openExport() {
  const s = settings.value
  const usable = usableProfiles.value.map((a) => a.id)
  exportAccounts.value = (s?.report.accounts ?? usable).filter((id) => usable.includes(id))
  if (exportAccounts.value.length === 0) exportAccounts.value = usable
  exportSections.value = [
    ...(s?.report.sections ?? ['numbers', 'followers', 'views', 'interactions', 'best']),
  ]
  note.value = s?.report.note ?? ''
  exportProblem.value = null
  exportOpen.value = true
}
function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value)
}
const exportQuery = computed(() => {
  const p = new URLSearchParams()
  if (period.value === 'custom' && data.value) {
    p.set('da', data.value.period.from)
    p.set('a', data.value.period.to)
  } else p.set('periodo', period.value)
  return p
})
async function rememberExport(): Promise<boolean> {
  exportProblem.value = null
  if (exportAccounts.value.length === 0) {
    exportProblem.value = t('insights.exportDialog.noProfiles')
    return false
  }
  if (!settings.value?.can.report) return true
  try {
    const saved = await call<InsightsSettings['report']>('PUT', `${base.value}/insights/settings`, {
      accounts: exportAccounts.value,
      sections: exportSections.value,
      note: note.value,
    })
    settings.value = { ...settings.value, report: saved }
    return true
  } catch (e) {
    exportProblem.value = failure(e).message
    return false
  }
}
async function openPdf() {
  if (exportSections.value.length === 0) {
    exportProblem.value = t('insights.exportDialog.noSections')
    return
  }
  // the tab opens now, while the click still counts: browsers block a later one
  const tab = window.open('', '_blank')
  if (!(await rememberExport())) {
    tab?.close()
    return
  }
  const p = new URLSearchParams(exportQuery.value)
  p.set('account', exportAccounts.value.join(','))
  p.set('sezioni', exportSections.value.join(','))
  const url = `/stampa/${encodeURIComponent(org.slug.value)}/${encodeURIComponent(client.value?.slug ?? '')}/report?${p.toString()}`
  if (tab) tab.location.href = url
  else window.location.href = url
  exportOpen.value = false
}
async function downloadCsv() {
  if (!(await rememberExport())) return
  const p = new URLSearchParams()
  if (period.value === 'custom' && data.value) {
    p.set('period', 'custom')
    p.set('from', data.value.period.from)
    p.set('to', data.value.period.to)
  } else p.set('period', period.value)
  p.set('accounts', exportAccounts.value.join(','))
  window.location.href = `${base.value}/insights/export.csv?${p.toString()}`
}

const linkOpen = ref(false)
const linkOn = ref(false)
const linkAccounts = ref<string[]>([])
const linkSections = ref<Section[]>([])
const linkSaving = ref(false)
const linkProblem = ref<string | null>(null)
function openLink() {
  const s = settings.value
  if (!s) return
  linkOn.value = s.link.enabled
  linkAccounts.value = [...s.link.accounts]
  linkSections.value = [...s.link.sections]
  linkProblem.value = null
  linkOpen.value = true
}
async function saveLink() {
  if (!settings.value) return
  linkSaving.value = true
  linkProblem.value = null
  try {
    const saved = await call<InsightsSettings['link']>('PUT', `${base.value}/insights/link`, {
      enabled: linkOn.value,
      accounts: linkAccounts.value,
      sections: linkSections.value,
    })
    settings.value = { ...settings.value, link: saved }
    linkOpen.value = false
    flash.value = t('insights.link.saved')
  } catch (e) {
    linkProblem.value = failure(e).message
  } finally {
    linkSaving.value = false
  }
}
const moreItems = computed(() =>
  settings.value?.can.link
    ? [[{ label: t('insights.link.menu'), icon: 'i-lucide-link', onSelect: openLink }]]
    : [],
)
const SWITCH_UI = { root: 'min-h-11 items-center', wrapper: 'ms-3' }
</script>

<template>
  <div class="flex flex-col gap-section" :data-ready="status === 'success' ? '' : undefined">
    <!-- the line of the tools: period, profiles, export -->
    <div class="flex flex-wrap items-center gap-3" data-insights-tools>
      <UDropdownMenu :items="periodItems" :content="{ align: 'start' }">
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-calendar"
          trailing-icon="i-lucide-chevron-down"
          class="max-md:flex-1"
        >
          <span
            ><span class="sr-only">{{ t('insights.period') }}: </span>{{ periodLabel }}</span
          >
          <span
            v-if="data && period !== 'custom'"
            class="font-normal text-(--app-text-muted) max-md:hidden"
            >{{ span(data.period) }}</span
          >
        </UButton>
      </UDropdownMenu>
      <SegmentedFilter
        v-if="known.length > 1"
        v-model="whoModel"
        :label="t('insights.profile')"
        :options="profiles"
        class="max-md:order-last max-md:w-full"
      />
      <span class="flex-1 max-md:hidden" />
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-download"
        :aria-label="t('insights.export')"
        :disabled="known.length === 0"
        data-insights-export
        @click="openExport"
        ><span class="max-md:hidden">{{ t('insights.export') }}</span></UButton
      >
      <UDropdownMenu v-if="moreItems.length > 0" :items="moreItems" :content="{ align: 'end' }">
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-ellipsis"
          :aria-label="t('insights.more')"
          data-insights-more
        />
      </UDropdownMenu>
    </div>

    <p v-if="flash" class="text-detail text-(--app-success)" role="status">{{ flash }}</p>
    <LoadFailed v-if="error" :text="t('insights.loadFailed')" @retry="refresh()" />
    <template v-else-if="!data">
      <div class="grid grid-cols-6 gap-3 max-lg:grid-cols-3 max-md:grid-cols-2" aria-hidden="true">
        <div
          v-for="i in 6"
          :key="i"
          class="h-[92px] animate-pulse rounded-card bg-(--app-surface-sunken)"
        />
      </div>
      <div class="h-64 animate-pulse rounded-card bg-(--app-surface-sunken)" aria-hidden="true" />
    </template>
    <EmptyState
      v-else-if="data.accounts.length === 0 && who === 'tutti'"
      icon="i-lucide-chart-line"
      :title="t('insights.noAccounts')"
      :text="t('insights.noAccountsText')"
    />
    <div
      v-else-if="permissionMissing"
      class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-(--app-border) bg-(--app-surface) px-4 py-3"
      data-insights-permission
    >
      <StatusDot tone="warning" label="" />
      <div class="min-w-0 flex-1">
        <p class="font-medium">{{ t('insights.permission') }}</p>
        <p class="text-detail text-(--app-text-muted)">
          {{ isOwner ? t('insights.permissionText') : t('insights.permissionAsk') }}
        </p>
      </div>
      <UButton
        v-if="isOwner"
        color="neutral"
        variant="outline"
        size="sm"
        :to="org.to('/impostazioni/integrazioni/meta')"
        >{{ t('insights.reconnect') }}</UButton
      >
    </div>

    <template v-else>
      <p
        v-if="allArriving || one?.status === 'arriving'"
        class="flex min-h-row items-center gap-3 rounded-card border border-(--app-border) bg-(--app-surface) px-4 py-3"
        data-insights-arriving
      >
        <UIcon name="i-lucide-hourglass" class="size-4 shrink-0 text-(--app-text-muted)" />
        <span class="min-w-0">
          <span class="block font-medium">{{ t('insights.arriving') }}</span>
          <span class="block text-detail text-(--app-text-muted)">{{
            t('insights.arrivingText')
          }}</span>
        </span>
      </p>
      <p
        v-else-if="one && ['rejected', 'waiting', 'unavailable'].includes(one.status)"
        class="flex items-center gap-2 text-detail text-(--app-text-muted)"
      >
        <StatusDot tone="warning" label="" />{{ t(`insights.${one.status}`) }}
      </p>

      <p
        v-if="partialFrom && !allArriving && one?.status !== 'arriving'"
        class="flex items-center gap-2 text-detail text-(--app-text-muted)"
        data-insights-partial
      >
        <StatusDot tone="warning" label="" />{{
          t('insights.partial', { day: short(partialFrom) })
        }}
      </p>

      <!-- the numbers -->
      <section :aria-label="t('insights.numbers')">
        <div
          class="grid gap-3 max-md:grid-cols-2"
          :class="tiles.length === 3 ? 'grid-cols-3' : 'grid-cols-6 max-xl:grid-cols-3'"
          data-insights-tiles
        >
          <div
            v-for="tile in tiles"
            :key="tile.key"
            class="flex min-w-0 flex-col gap-1 rounded-card border border-(--app-border) bg-(--app-surface) px-4 py-3.5"
          >
            <span class="truncate text-detail text-(--app-text-muted)">{{ tile.label }}</span>
            <span class="text-[26px] leading-8 font-semibold tracking-[-0.01em] tabular-nums">{{
              tile.value === null ? '—' : full(tile.value)
            }}</span>
            <span
              v-if="tile.change && (trend(tile.change) || tile.change.kind === 'previous')"
              class="inline-flex items-center gap-1 text-detail tabular-nums"
              :class="
                trend(tile.change) === 'up' ? 'text-(--app-success)' : 'text-(--app-text-muted)'
              "
            >
              <UIcon
                v-if="trend(tile.change)"
                :name="
                  trend(tile.change) === 'up'
                    ? 'i-lucide-arrow-up-right'
                    : 'i-lucide-arrow-down-right'
                "
                class="size-3.5"
                aria-hidden="true"
              />{{ changeText(tile.change) }}
            </span>
            <span
              v-else-if="tile.value === null && !allArriving"
              class="text-detail text-(--app-text-muted)"
              :title="t('insights.notAvailableHint')"
              >{{ t('insights.notAvailable') }}</span
            >
            <span v-else class="text-detail text-(--app-text-muted)">&nbsp;</span>
          </div>
        </div>
        <div class="mt-2 flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
          <p class="text-detail text-(--app-text-muted)">{{ tilesNote }}</p>
          <!-- «Aggiorna»: asks Meta now, once every 5 minutes for the client (scelta 13) -->
          <span
            class="-my-1 flex min-w-0 items-center gap-1 text-detail text-(--app-text-muted)"
            data-insights-refresh
          >
            <span aria-live="polite"
              >{{
                readAt ? t('insights.readAt', { when: whenText(readAt) }) : t('insights.readNever')
              }}<template v-if="failedAt">
                · {{ t('insights.readFailed', { when: whenText(failedAt) }) }}</template
              ><template v-if="refreshAfter">
                · {{ t('insights.againFrom', { time: timeOf(refreshAfter) }) }}</template
              ></span
            >
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-lucide-refresh-cw"
              class="text-detail"
              :class="refreshAfter ? 'opacity-50' : ''"
              :aria-disabled="refreshAfter || refreshing ? 'true' : undefined"
              :loading="refreshing"
              @click="refreshNow"
              >{{ t('insights.refresh') }}</UButton
            >
          </span>
        </div>
        <p v-if="refreshNote" class="mt-1 text-detail text-(--app-text-muted)" role="status">
          {{ refreshNote }}
        </p>
      </section>

      <!-- per profile, only with «Tutti» -->
      <section v-if="!one && accounts.length > 1" :aria-label="t('insights.perProfile')">
        <SectionHead :title="t('insights.perProfile')" />
        <ListSurface
          columns="minmax(0,1fr) 120px 120px 120px 110px 130px"
          :head="[
            t('insights.profileHead'),
            t('insights.tiles.followers'),
            t('insights.tiles.views'),
            t('insights.tiles.reach'),
            t('insights.tiles.interactions'),
            t('insights.postsHead'),
          ]"
          :label="t('insights.perProfile')"
        >
          <ListRow
            v-for="a in accounts"
            :key="a.id"
            class="max-md:grid-cols-[minmax(0,1fr)_auto]"
            data-insights-profile-row
          >
            <span role="cell" class="min-w-0">
              <button
                type="button"
                class="flex min-w-0 max-w-full items-center gap-2.5 text-start underline-offset-3 hover:underline"
                @click="whoModel = a.id"
              >
                <UIcon :name="iconOf(a.platform)" class="size-4 shrink-0" aria-hidden="true" /><b
                  class="truncate font-medium"
                  >{{ nameOf(a) }}</b
                >
              </button>
            </span>
            <template v-if="a.status !== 'permission_missing'">
              <span role="cell" class="tabular-nums"
                >{{
                  a.summary.numbers.followers.value === null
                    ? '—'
                    : full(a.summary.numbers.followers.value)
                }}
                <span
                  v-if="a.summary.followersGained"
                  class="text-detail"
                  :class="
                    a.summary.followersGained > 0
                      ? 'text-(--app-success)'
                      : 'text-(--app-text-muted)'
                  "
                  >{{ signed(a.summary.followersGained, 'count') }}</span
                ></span
              >
              <span role="cell" class="tabular-nums max-md:hidden">{{
                a.summary.numbers.views.value === null ? '—' : full(a.summary.numbers.views.value)
              }}</span>
              <span role="cell" class="tabular-nums max-md:hidden">{{
                a.summary.numbers.reach.value === null ? '—' : full(a.summary.numbers.reach.value)
              }}</span>
              <span role="cell" class="tabular-nums max-md:hidden">{{
                a.summary.numbers.interactions.value === null
                  ? '—'
                  : full(a.summary.numbers.interactions.value)
              }}</span>
              <span role="cell" class="tabular-nums max-md:hidden">{{
                a.summary.stories > 0
                  ? t('insights.storiesCount', {
                      posts: a.summary.posts.value ?? 0,
                      stories: a.summary.stories,
                    })
                  : (a.summary.posts.value ?? 0)
              }}</span>
            </template>
            <span v-else role="cell" class="col-span-5 max-md:col-span-1"
              ><StatusDot tone="warning" :label="t('insights.permissionShort')"
            /></span>
          </ListRow>
        </ListSurface>
      </section>

      <!-- the charts -->
      <div class="grid items-start gap-8 max-md:gap-7 min-[1280px]:grid-cols-2">
        <section aria-labelledby="ch-followers">
          <SectionHead
            :title="one ? t('insights.tiles.followers') : t('insights.followersGained')"
          />
          <span id="ch-followers" class="sr-only">{{
            one ? t('insights.followersChart') : t('insights.gainedChart')
          }}</span>
          <div class="rounded-card border border-(--app-border) bg-(--app-surface) p-4 max-md:p-3">
            <p v-if="followersRange" class="mb-2 text-detail text-(--app-text-muted)">
              {{ followersRange }}
            </p>
            <div
              v-if="followersSeries.length > 1"
              class="mb-2 flex gap-4 text-detail"
              aria-hidden="true"
            >
              <span
                v-for="s in followersSeries"
                :key="s.name"
                class="inline-flex items-center gap-1.5"
                ><i
                  class="h-0.5 w-3.5 rounded"
                  :class="s.slot === 1 ? 'bg-(--chart-1)' : 'bg-(--chart-2)'"
                />{{ s.name }}</span
              >
            </div>
            <p v-if="!hasSeries(followersSeries)" class="py-16 text-center text-(--app-text-muted)">
              {{ t('insights.chartFromFirstDay') }}
            </p>
            <InsightsLineChart
              v-else
              :title="one ? t('insights.followersChart') : t('insights.gainedChart')"
              :labels="labels"
              :full-labels="fullLabels"
              :series="followersSeries"
              :from-min="!!one"
            />
          </div>
        </section>
        <section v-if="one" aria-labelledby="ch-views">
          <SectionHead :title="t('insights.viewsReach')" />
          <span id="ch-views" class="sr-only">{{ t('insights.viewsReachChart') }}</span>
          <div class="rounded-card border border-(--app-border) bg-(--app-surface) p-4 max-md:p-3">
            <div class="mb-2 flex gap-4 text-detail" aria-hidden="true">
              <span class="inline-flex items-center gap-1.5"
                ><i class="h-0.5 w-3.5 rounded bg-(--chart-1)" />{{
                  t('insights.tiles.views')
                }}</span
              >
              <span class="inline-flex items-center gap-1.5"
                ><i class="h-0.5 w-3.5 rounded bg-(--chart-2)" />{{
                  t('insights.tiles.reach')
                }}</span
              >
            </div>
            <p v-if="!hasSeries(viewsSeries)" class="py-16 text-center text-(--app-text-muted)">
              {{ t('insights.chartFromFirstDay') }}
            </p>
            <InsightsLineChart
              v-else
              :title="t('insights.viewsReachChart')"
              :labels="labels"
              :full-labels="fullLabels"
              :series="viewsSeries"
            />
          </div>
        </section>
      </div>

      <div
        v-if="one && !allArriving && (interactionRows.length > 0 || one.summary.byType.length > 0)"
        class="grid items-start gap-8 max-md:gap-7 min-[1280px]:grid-cols-2"
      >
        <section v-if="interactionRows.length > 0" :aria-label="t('insights.byInteraction')">
          <SectionHead :title="t('insights.byInteraction')" />
          <div
            class="flex flex-col gap-3.5 rounded-card border border-(--app-border) bg-(--app-surface) p-4"
          >
            <div
              v-for="i in interactionRows"
              :key="i.key"
              class="grid grid-cols-[100px_minmax(0,1fr)_auto] items-center gap-3"
            >
              <span>{{ i.label }}</span>
              <span class="flex items-center gap-2">
                <i class="h-3 rounded-e-[4px] bg-(--chart-1)" :style="{ width: i.width }" />
                <span class="text-detail font-medium tabular-nums">{{ compact(i.value) }}</span>
              </span>
              <span
                class="text-end text-detail tabular-nums"
                :class="
                  trend(i.change) === 'up' ? 'text-(--app-success)' : 'text-(--app-text-muted)'
                "
                >{{ changeText(i.change) }}</span
              >
            </div>
          </div>
        </section>
        <section v-if="one.summary.byType.length > 0" :aria-label="t('insights.byType')">
          <SectionHead :title="t('insights.byType')" />
          <ListSurface
            columns="minmax(0,1fr) 56px 120px 110px"
            :head="[
              t('insights.typeHead'),
              t('insights.postsHead'),
              t('insights.avgViews'),
              t('insights.avgInteractions'),
            ]"
            :label="t('insights.byType')"
          >
            <ListRow
              v-for="r in one.summary.byType"
              :key="r.type"
              class="max-md:grid-cols-[minmax(0,1fr)_auto_auto] max-md:gap-x-4"
            >
              <span role="cell" class="flex items-center gap-2.5"
                ><UIcon
                  :name="TYPE_ICONS[r.type] ?? 'i-lucide-file'"
                  class="size-4 text-(--app-text-muted)"
                  aria-hidden="true"
                />{{ t(`insights.types.${r.type}`) }}</span
              >
              <span role="cell" class="tabular-nums">{{ full(r.posts) }}</span>
              <span role="cell" class="tabular-nums">{{
                r.avgViews === null ? '—' : full(r.avgViews)
              }}</span>
              <span role="cell" class="tabular-nums max-md:hidden">{{
                r.avgInteractions === null ? '—' : full(r.avgInteractions)
              }}</span>
            </ListRow>
          </ListSurface>
        </section>
      </div>

      <!-- the best posts -->
      <section v-if="!allArriving" :aria-label="t('insights.best')">
        <SectionHead :title="t('insights.best')">
          <UDropdownMenu :items="orderItems" :content="{ align: 'end' }">
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              trailing-icon="i-lucide-chevron-down"
              class="text-detail"
              >{{ t(`insights.order.${order}`) }}</UButton
            >
          </UDropdownMenu>
        </SectionHead>
        <EmptyState
          v-if="data.topPosts.length === 0"
          icon="i-lucide-image-off"
          :title="t('insights.bestNone')"
          :text="t('insights.bestNoneText')"
        />
        <ListSurface
          v-else
          columns="minmax(0,1fr) 120px 120px 110px"
          :head="[
            t('insights.bestHead'),
            t('insights.tiles.views'),
            t('insights.tiles.reach'),
            t('insights.tiles.interactions'),
          ]"
          :label="t('insights.best')"
        >
          <ListRow
            v-for="p in data.topPosts"
            :key="p.id"
            class="max-md:grid-cols-[minmax(0,1fr)_auto]"
            data-insights-best
          >
            <span role="cell" class="flex min-w-0 items-center gap-3">
              <span
                class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-thumb bg-(--app-surface-sunken) outline outline-1 -outline-offset-1 outline-(--app-img-outline)"
                ><img
                  v-if="thumbOf(p)"
                  :src="thumbOf(p) ?? undefined"
                  alt=""
                  loading="lazy"
                  class="size-full object-cover" /><UIcon
                  v-else
                  :name="TYPE_ICONS[p.kind] ?? 'i-lucide-image'"
                  class="size-4 text-(--app-text-muted)"
                  aria-hidden="true"
              /></span>
              <span class="min-w-0">
                <NuxtLink
                  v-if="postLink(p)"
                  :to="postLink(p) ?? ''"
                  class="block truncate font-medium underline-offset-3 hover:underline"
                  >{{ postTitle(p) }}</NuxtLink
                >
                <a
                  v-else-if="p.permalink"
                  :href="p.permalink"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="block truncate font-medium underline-offset-3 hover:underline"
                  >{{ postTitle(p) }}</a
                >
                <span v-else class="block truncate font-medium">{{ postTitle(p) }}</span>
                <span class="flex items-center gap-1.5 truncate text-detail text-(--app-text-muted)"
                  ><UIcon
                    v-if="!one"
                    :name="iconOf(p.platform)"
                    class="size-3.5"
                    :aria-label="
                      accountOf(p.accountId) ? nameOf(accountOf(p.accountId)!) : undefined
                    "
                  />{{ t(`insights.types.${p.kind}`) }} · {{ postWhen(p) }}</span
                >
              </span>
            </span>
            <span role="cell" class="tabular-nums max-md:hidden">{{ num(p.numbers.views) }}</span>
            <span role="cell" class="tabular-nums max-md:hidden">{{ num(p.numbers.reach) }}</span>
            <span role="cell" class="tabular-nums max-md:text-end"
              >{{ num(p.numbers[order === 'interactions' ? 'interactions' : order])
              }}<span class="ms-1 text-detail text-(--app-text-muted) md:hidden">
                {{
                  order === 'interactions'
                    ? t('insights.interactionsUnit')
                    : t(`insights.tiles.${order}`).toLowerCase()
                }}</span
              ></span
            >
          </ListRow>
        </ListSurface>
        <p class="mt-2 text-detail text-(--app-text-muted)">{{ t('insights.bestNote') }}</p>
      </section>
    </template>

    <!-- «Da… a…» -->
    <UModal v-model:open="rangeOpen" :title="t('insights.rangeTitle')" :ui="DIALOG_UI">
      <template #body>
        <div class="flex flex-col gap-4">
          <div class="grid grid-cols-2 gap-3 max-md:grid-cols-1">
            <UFormField :label="t('insights.from')"
              ><DayField v-model="from" :label="t('insights.from')" :today="data?.today ?? ''"
            /></UFormField>
            <UFormField :label="t('insights.to')"
              ><DayField v-model="to" :label="t('insights.to')" :today="data?.today ?? ''"
            /></UFormField>
          </div>
          <p v-if="rangeProblem" class="text-detail text-(--app-danger)" role="alert">
            {{ rangeProblem }}
          </p>
          <p class="text-detail text-(--app-text-muted)">
            {{
              data?.firstDay
                ? t('insights.firstDay', { day: long(data.firstDay) })
                : t('insights.firstDayNone')
            }}
          </p>
        </div>
      </template>
      <template #footer>
        <UButton color="neutral" variant="outline" @click="rangeOpen = false">{{
          t('insights.cancel')
        }}</UButton>
        <UButton :disabled="!from || !to || !!rangeProblem" @click="showRange">{{
          t('insights.show')
        }}</UButton>
      </template>
    </UModal>

    <!-- the client's link: apart from the report, who manages the links -->
    <UModal v-model:open="linkOpen" :title="t('insights.link.title')" :ui="DIALOG_UI">
      <template #body>
        <div class="flex flex-col gap-5" data-insights-link-dialog>
          <USwitch
            v-model="linkOn"
            :label="t('insights.link.switch')"
            :description="t('insights.link.switchHelp')"
            :ui="SWITCH_UI"
          />
          <fieldset class="flex flex-col gap-2" :class="linkOn ? '' : 'opacity-50'">
            <legend class="mb-2 font-medium">{{ t('insights.exportDialog.profiles') }}</legend>
            <div class="flex flex-col gap-2.5">
              <div v-for="a in known" :key="a.id" class="flex items-center gap-2.5">
                <UCheckbox
                  :model-value="linkAccounts.includes(a.id)"
                  :disabled="!linkOn"
                  :aria-label="nameOf(a)"
                  @update:model-value="
                    (v) => (linkAccounts = toggle(linkAccounts, a.id, v === true))
                  "
                />
                <UIcon :name="iconOf(a.platform)" class="size-4" aria-hidden="true" />
                <span>{{ nameOf(a) }}</span>
                <StatusDot
                  v-if="a.permissionMissing"
                  tone="warning"
                  :label="t('insights.permissionShort')"
                  class="text-detail"
                />
              </div>
            </div>
          </fieldset>
          <fieldset class="flex flex-col gap-2" :class="linkOn ? '' : 'opacity-50'">
            <legend class="mb-2 font-medium">{{ t('insights.exportDialog.sections') }}</legend>
            <div class="grid grid-cols-2 gap-x-4 gap-y-2.5 max-md:grid-cols-1">
              <UCheckbox
                v-for="s in SECTIONS"
                :key="s"
                :model-value="linkSections.includes(s)"
                :label="t(`insights.sections.${s}`)"
                :disabled="!linkOn"
                @update:model-value="(v) => (linkSections = toggle(linkSections, s, v === true))"
              />
            </div>
          </fieldset>
          <p class="text-detail text-(--app-text-muted)">
            {{ t('insights.link.appliesTo', { name: client?.name ?? '' }) }}
          </p>
          <p v-if="linkProblem" class="text-detail text-(--app-danger)" role="alert">
            {{ linkProblem }}
          </p>
        </div>
      </template>
      <template #footer>
        <UButton
          color="neutral"
          variant="outline"
          class="max-md:flex-1 max-md:justify-center"
          @click="linkOpen = false"
          >{{ t('insights.cancel') }}</UButton
        >
        <UButton
          class="max-md:flex-1 max-md:justify-center"
          :loading="linkSaving"
          data-insights-link-save
          @click="saveLink"
          >{{ t('insights.save') }}</UButton
        >
      </template>
    </UModal>

    <!-- «Esporta» -->
    <UModal v-model:open="exportOpen" :title="t('insights.exportDialog.title')" :ui="DIALOG_UI">
      <template #body>
        <div class="flex flex-col gap-6" data-insights-export-dialog>
          <div class="flex flex-col gap-2">
            <span class="font-medium">{{ t('insights.exportDialog.period') }}</span>
            <div class="flex items-center gap-3">
              <span
                >{{ periodLabel
                }}<template v-if="data && period !== 'custom'">
                  · {{ span(data.period) }}</template
                ></span
              ><span class="flex-1" />
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                @click="
                  () => {
                    exportOpen = false
                    openRange()
                  }
                "
                >{{ t('insights.exportDialog.change') }}</UButton
              >
            </div>
          </div>
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-2 font-medium">{{ t('insights.exportDialog.profiles') }}</legend>
            <div class="flex flex-col gap-2.5">
              <div v-for="a in known" :key="a.id" class="flex items-center gap-2.5">
                <UCheckbox
                  :model-value="exportAccounts.includes(a.id)"
                  :disabled="a.permissionMissing"
                  :aria-label="nameOf(a)"
                  @update:model-value="
                    (v) => (exportAccounts = toggle(exportAccounts, a.id, v === true))
                  "
                />
                <UIcon :name="iconOf(a.platform)" class="size-4" aria-hidden="true" />
                <span :class="a.permissionMissing ? 'text-(--app-text-muted)' : ''">{{
                  nameOf(a)
                }}</span>
                <StatusDot
                  v-if="a.permissionMissing"
                  tone="warning"
                  :label="t('insights.permissionShort')"
                  class="text-detail"
                />
              </div>
            </div>
          </fieldset>
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-2 font-medium">{{ t('insights.exportDialog.sections') }}</legend>
            <div class="grid grid-cols-2 gap-x-4 gap-y-2.5 max-md:grid-cols-1">
              <UCheckbox
                v-for="s in SECTIONS"
                :key="s"
                :model-value="exportSections.includes(s)"
                :label="t(`insights.sections.${s}`)"
                @update:model-value="
                  (v) => (exportSections = toggle(exportSections, s, v === true))
                "
              />
            </div>
          </fieldset>
          <UFormField
            v-if="settings?.can.report"
            :label="t('insights.exportDialog.note')"
            :hint="t('insights.exportDialog.noteHint')"
            :help="t('insights.exportDialog.noteHelp')"
          >
            <UTextarea
              autocomplete="off"
              v-model="note"
              :rows="3"
              class="w-full"
              :maxlength="1000"
            />
          </UFormField>
          <div v-else-if="note" class="flex flex-col gap-1">
            <span class="font-medium">{{ t('insights.exportDialog.note') }}</span>
            <p class="whitespace-pre-line">{{ note }}</p>
            <p class="text-detail text-(--app-text-muted)">
              {{ t('insights.exportDialog.noteReadOnly') }}
            </p>
          </div>
          <div class="flex flex-col gap-2">
            <span class="font-medium">{{ t('insights.exportDialog.logos') }}</span>
            <p class="text-detail text-(--app-text-muted)">
              {{ t('insights.exportDialog.logosHelp') }}
            </p>
          </div>
          <p v-if="exportProblem" class="text-detail text-(--app-danger)" role="alert">
            {{ exportProblem }}
          </p>
        </div>
      </template>
      <template #footer>
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-sheet"
          class="max-md:flex-1 max-md:justify-center"
          data-insights-csv
          @click="downloadCsv"
          >{{ t('insights.exportDialog.csv') }}</UButton
        >
        <UButton
          icon="i-lucide-file-text"
          class="max-md:flex-1 max-md:justify-center"
          data-insights-pdf
          @click="openPdf"
          >{{ t('insights.exportDialog.pdf') }}</UButton
        >
      </template>
    </UModal>
  </div>
</template>
