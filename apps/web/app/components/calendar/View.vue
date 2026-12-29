<script setup lang="ts">
import type { CalendarEntry, CalendarPost } from '@app/contracts'
import type { CalendarShow, LocalDate, QuickFilter } from '@app/domain'
import type { FilterOption } from '~/components/calendar/Filters.vue'
import type { WorkspaceView } from '~/composables/useOrganization'
import {
  CALENDAR_NEW_POST,
  periodLabel,
  postsByDay,
  type CalendarCardInfo,
  type PeriodView,
} from '~/utils/calendar'
import { newPostQuery } from '~/utils/new-post-address'
import type { PostType } from '~/utils/post-editor'
import { mayMove } from '~/utils/calendar-move'
import { mayHandleTrashed, mayTrash, trashNote } from '~/utils/trash'
import { cardLook } from '~/utils/calendar'
import { canPreparePlan } from '~/utils/plan'
import { CALENDAR_MOVING } from '~/composables/useCalendarMove'
import type { DropdownMenuItem } from '@nuxt/ui'

/**
 * The calendar (spec §11.4, screen 07, plan 09 Task 3), for «Tutti i clienti» or one client: one
 * bar with the arrows, the period, «Oggi», the views, «⋯» and «Filtri» (pre-1.0 review, 1 and 2);
 * under it only what is there: the search of the list, «● N con problema», «Eliminati»; then the
 * month, the week or the list. Everything it shows is in the address (useCalendar). A click on a
 * post opens it as the list does: the editor, or the page of its outcome once it is on its way.
 */
const props = defineProps<{
  /** the client of the context; null: «Tutti i clienti» */
  workspace: WorkspaceView | null
  /** the accounts of the profile of the context (§14.6); null: the whole client */
  profileAccountIds: string[] | null
  /** the client's profiles, for the filter of the accounts */
  profiles: WorkspaceProfile[]
  /** the context is known: the clients are read, and the profile asked for */
  ready: boolean
  /** opens the client's links («Condividi», plan 10 Task 6), from the «⋯» of the bar */
  share?: (() => void) | null
}>()

const org = useOrganization()
const route = useRoute()
const { t } = useI18n()
const { data: workspaces } = useWorkspaces()

const cal = useCalendar({
  workspaceId: computed(() => props.workspace?.id ?? null),
  accountIds: computed(() => props.profileAccountIds),
  ready: computed(() => props.ready),
})
const { view, date, period, today, filters, status, data, grid } = cal

// ---- moving a post (plan 09 Task 4): dragged onto a day on a computer, «Sposta…» everywhere
const mover = useCalendarMove({
  posts: cal.posts,
  timeZone: cal.timeZone,
  today,
  patch: cal.patchPost,
  reload: cal.refresh,
  // a file of the library dropped on a day: the new post of that day, with the file
  onFile: (date, fileId) => {
    const to = newPostOn(date)
    if (to) void navigateTo({ ...to, query: { ...to.query, file: fileId } })
  },
})
const { problem: moveProblem, toast: moveToast, dialog: moveDialog } = mover

// ---- the «+» of a day (plan 09 Scelta 4): today and ahead, for who may write a draft. Inside a
// client its editor; in «Tutti i clienti» `post/nuovo`, which asks for the client first
const writes = (w: { myRole: string; archivedAt: string | null }) =>
  w.myRole !== 'viewer' && w.archivedAt === null
const canWrite = computed(() =>
  props.workspace
    ? writes(props.workspace)
    : (workspaces.value?.items ?? []).some((w) => writes(w)),
)
function newPostOn(date: LocalDate) {
  if (!canWrite.value || date < today.value) return null
  const query = { ...newPostQuery({ day: date }), ...keep.value }
  return props.workspace
    ? { path: org.to(`/spazi/${encodeURIComponent(props.workspace.slug)}/post/nuovo`), query }
    : { path: org.to('/post/nuovo'), query }
}
provide(CALENDAR_NEW_POST, newPostOn)

// ---- «Libreria» (plan 09 Scelta 5): inside a client, for who uses its library, on a computer;
// closed until asked, so the calendar stays wide
const libraryOffered = computed(
  () => props.workspace !== null && usesLibrary(props.workspace) && !props.workspace.archivedAt,
)
const libraryOpen = ref(false)

// ---- the bar
const label = computed(() => {
  // «Oggi» and «Questa settimana» in the list say their own days, not the 42 of a page
  const q = cal.quickDays.value
  if (view.value === 'list' && q?.from && q.to)
    return q.from === q.to ? capitalDay(q.from) : periodLabel('week', q.from)
  return periodLabel(view.value, date.value)
})
const LONG_DAY = new Intl.DateTimeFormat('it-IT', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const capitalDay = (d: LocalDate) => {
  const long = LONG_DAY.format(new Date(`${d}T00:00:00Z`))
  return long.charAt(0).toUpperCase() + long.slice(1)
}
const isToday = computed(() => period.value.days.includes(today.value))
// «Griglia» of Instagram, the fourth view inside a client (plan 09 Scelta 10)
const views = computed(() => [
  { value: 'month' as const, label: t('calendar.view.month') },
  { value: 'week' as const, label: t('calendar.view.week') },
  { value: 'list' as const, label: t('calendar.view.list') },
  ...(props.workspace ? [{ value: 'grid' as const, label: t('calendar.view.grid') }] : []),
])
const chosenView = computed({
  get: (): PeriodView | 'grid' => (grid.value ? 'grid' : view.value),
  set: (v: PeriodView | 'grid') => void cal.setView(v),
})

// the quick filters (spec §11.4, plan 09 Task 2) are the group «Stato» of «Filtri» (pre-1.0
// review, 1): the posts' states only. «Da preparare» is «Mostra: Piano», «Oggi» and «Questa
// settimana» are the arrows and the days of the list; they stay in the address and in the API
// for the links and the agents that use them, and an address with one of them still shows it here
type Quick = 'all' | QuickFilter | 'trashed'
const QUICK_ORDER = [
  'to_publish',
  'published',
  'with_problem',
] as const satisfies readonly QuickFilter[]
const plans = computed(() => org.organization.value?.modules.plan === true)
const quickOptions = computed(() => {
  const q = filters.value.quick
  const kept = q !== null && !(QUICK_ORDER as readonly QuickFilter[]).includes(q) ? [q] : []
  return [
    { value: 'all' as const, label: t('calendar.quick.all') },
    ...[...QUICK_ORDER, ...kept]
      .filter((x) => x !== 'to_prepare' || plans.value)
      .map((x) => ({ value: x, label: t(`calendar.quick.${x}`) })),
  ]
})
const trashView = cal.trashView
const quick = computed<Quick>({
  get: () => {
    if (trashView.value) return 'trashed'
    const q = filters.value.quick
    // «Da preparare» left in an address with the plan off: no option of its own to show
    return q === null || (q === 'to_prepare' && !plans.value) ? 'all' : q
  },
  set: (q) => {
    if (q === 'trashed') void cal.setTrash(true)
    else if (trashView.value) void cal.setTrash(false).then(() => q !== 'all' && cal.setQuick(q))
    else void cal.setQuick(q === 'all' ? null : q)
  },
})
/** «Oggi» or «Questa settimana»: their days are all there is, no arrows (nor pages in the list) */
const quickDays = computed(() => cal.quickDays.value !== null)
const quickList = computed(() => view.value === 'list' && quickDays.value)

// ---- the options of «Filtri»
const clientOptions = computed<FilterOption[]>(() =>
  props.workspace
    ? []
    : (workspaces.value?.items ?? [])
        .filter((w) => w.archivedAt === null)
        .map((w) => ({ id: w.id, label: w.name })),
)
const PLATFORM_ICON = { instagram: 'i-lucide-instagram', facebook: 'i-lucide-facebook' } as const
/**
 * Profiles, authors and labels are a client's (§11.4): the context's, or in «Tutti i clienti»
 * the only client chosen in «Filtri» (one read of its profiles, people and labels).
 */
const filterClientId = cal.filterClientId
const pickedClientId = computed(() => (props.workspace ? null : filterClientId.value))
const pickedProfiles = useWorkspaceProfiles(pickedClientId)
watch(
  pickedClientId,
  (id) => {
    // the last client's profiles are not offered under this one while its own are read
    pickedProfiles.data.value = undefined
    if (id) void pickedProfiles.execute()
  },
  { immediate: true },
)
const filterProfiles = computed(() =>
  props.workspace ? props.profiles : (pickedProfiles.data.value?.items ?? []),
)
const accountOptions = computed<FilterOption[]>(() => {
  if (!filterClientId.value || props.profileAccountIds) return []
  return filterProfiles.value.flatMap((p) =>
    instagramFirst([p])
      .flatMap((x) => x.accounts)
      .map((a) => ({
        id: a.id,
        label: a.platform === 'instagram' && a.username ? `@${a.username}` : a.name,
        icon: PLATFORM_ICON[a.platform],
      })),
  )
})
// the people of the client, for «Autore»
const authors = ref<FilterOption[]>([])
watch(
  filterClientId,
  async (id, _, onCleanup) => {
    authors.value = []
    if (!id) return
    // a late answer for the client left behind does not take the place of this one's
    let gone = false
    onCleanup(() => (gone = true))
    try {
      const res = await $fetch<{ items: { userId: string; displayName: string }[] }>(
        org.api(`/workspaces/${encodeURIComponent(id)}/members`),
      )
      if (!gone) authors.value = res.items.map((m) => ({ id: m.userId, label: m.displayName }))
    } catch {
      // without the people the filter of the authors is not offered
    }
  },
  { immediate: true },
)
const { labels } = useContentSettings(filterClientId)
// the labels are the client's: none without one, where the last client's would linger
const labelOptions = computed(() =>
  (filterClientId.value ? (labels.value ?? []) : []).map((l) => ({
    id: l.id,
    label: l.name,
    color: l.color,
  })),
)
/** «Filtri» in «Tutti i clienti» without one client: why profiles, authors and labels are not there */
const filtersHint = computed(() => (filterClientId.value ? null : t('calendar.filters.oneClient')))
const labelsById = computed(() => new Map((labels.value ?? []).map((l) => [l.id, l])))

// ---- the cards
const clientsById = computed(
  () => new Map((workspaces.value?.items ?? []).map((w) => [w.id, w] as const)),
)
const keep = computed(() => {
  const profilo = route.query['profilo']
  return typeof profilo === 'string' && profilo !== '' ? { profilo } : {}
})
const PLATFORMS = ['instagram', 'facebook'] as const
// the moment the notes of the rows count from: «Va negli Eliminati tra 5 giorni» (Scelta 12)
// the server's moment while the browser takes over the page the server drew (plan 11 Task 7)
const now = ref(usePanelMoment().now.value)
watch([cal.data, cal.drafts], () => (now.value = new Date()))
function cardOf(p: CalendarPost & { markTitle?: string | null }): CalendarCardInfo {
  const client = clientsById.value.get(p.workspaceId)
  const state = postStateLabel(p, t)
  const note = client?.archivedAt ? null : trashNote(p, now.value)
  return {
    kind: 'post',
    id: p.id,
    date: p.localDate,
    time: p.localTime ? formatTime(p.localTime) : null,
    title: postTitle(p, t),
    client: client?.name ?? '',
    status: p.status,
    state: state.label,
    tone: state.tone,
    draft: p.status === 'draft',
    thumb: p.thumbnail
      ? org.api(
          `/workspaces/${encodeURIComponent(p.workspaceId)}/media/${encodeURIComponent(p.thumbnail.mediaId)}/file/${p.thumbnail.variant}`,
        )
      : null,
    type: p.type,
    platforms: PLATFORMS.filter((pl) => p.accounts.some((a) => a.platform === pl)),
    agentVia: p.agentVia,
    labels: p.labelIds
      .map((id) => labelsById.value.get(id))
      .filter((l) => l !== undefined)
      .map((l) => ({ id: l.id, name: l.name, color: l.color })),
    movable:
      p.trashedAt === null &&
      !mover.pending.value.has(p.id) &&
      mayMove(p, client, org.me.value?.id ?? null),
    workspaceId: p.workspaceId,
    trashable: !trashing.value.has(p.id) && mayTrash(p, client, org.me.value?.id ?? null),
    trashed: p.trashedAt !== null,
    handleable:
      p.trashedAt !== null &&
      !trashing.value.has(p.id) &&
      mayHandleTrashed(p, client, org.me.value?.id ?? null),
    note: note ? t(note.key, { n: note.n }, note.n) : null,
    to: {
      path: org.to(
        `/spazi/${encodeURIComponent(client?.slug ?? '')}/post/${encodeURIComponent(p.id)}`,
      ),
      query: keep.value,
    },
  }
}
// a content of the plan still to prepare (§11.12): the fields the plan declares (PlanEntryData)
const PLAN_TONE = { to_prepare: 'neutral', due_soon: 'warning', late: 'danger' } as const
const PLAN_TYPES: readonly string[] = ['photo', 'carousel', 'reel', 'story']
function planCardOf(e: CalendarEntry): CalendarCardInfo | null {
  const type = e.data['type']
  const state = e.data['state']
  if (typeof type !== 'string' || !PLAN_TYPES.includes(type)) return null
  const known = state === 'due_soon' || state === 'late' ? state : 'to_prepare'
  const client = clientsById.value.get(e.workspaceId)
  return {
    kind: 'plan',
    id: e.id,
    date: e.localDate,
    time: e.localTime ? formatTime(e.localTime) : null,
    title: e.title,
    client: client?.name ?? '',
    status: null,
    state: t(`calendar.plan.state.${known}`),
    tone: PLAN_TONE[known],
    draft: false,
    thumb: null,
    type: type as PostType,
    platforms: [],
    labels: [],
    movable: false,
    to: {
      path: org.to('/piano'),
      query: { ...(client ? { spazio: client.slug } : {}), giorno: e.localDate },
    },
  }
}
const byDay = computed(() => {
  const plan = cal.entries.value
    .filter((e) => e.source === 'plan')
    .map((e) => ({ e, card: planCardOf(e) }))
    .filter((x) => x.card !== null)
  const rows = [
    // a post of a client not in the list (the list did not load) would have no page to open
    ...cal.posts.value
      .filter((p) => clientsById.value.has(p.workspaceId))
      .map((p) => ({
        id: p.id,
        localDate: p.localDate,
        localTime: p.localTime,
        card: cardOf(p),
      })),
    ...plan.map(({ e, card }) => ({
      id: e.id,
      localDate: e.localDate,
      localTime: e.localTime,
      card: card as CalendarCardInfo,
    })),
  ]
  return new Map([...postsByDay(rows)].map(([d, list]) => [d, list.map((r) => r.card)] as const))
})

// ---- the card's menu: «Sposta…» where it moves, and «Duplica» (plan 09 Task 10) for who writes
// drafts in the post's client, as on the post's page
const duplicate = reactive({
  open: false,
  client: null as WorkspaceView | null,
  postId: '',
  time: null as string | null,
})
const clientOfPost = (workspaceId: string) =>
  props.workspace?.id === workspaceId ? props.workspace : clientsById.value.get(workspaceId)
function duplicateActions(card: CalendarCardInfo): DropdownMenuItem[][] {
  if (card.kind !== 'post') return []
  const post = cal.posts.value.find((p) => p.id === card.id)
  const client = post ? clientOfPost(post.workspaceId) : undefined
  if (!post || !client || !writes(client)) return []
  return [
    [
      {
        label: t('bulk.duplicate.action'),
        icon: 'i-lucide-copy',
        onSelect: () =>
          Object.assign(duplicate, { open: true, client, postId: post.id, time: card.time }),
      },
    ],
  ]
}
// ---- a content of the plan (§11.12): the calendar does not plan, its card opens the content
// in «Piano editoriale» or prepares its post (`post/nuovo?piano=`), for who prepares in its
// client (controllo B, 29/12)
function planActions(card: CalendarCardInfo): DropdownMenuItem[][] {
  if (card.kind !== 'plan') return []
  const entry = cal.entries.value.find((e) => e.source === 'plan' && e.id === card.id)
  const client = entry ? clientOfPost(entry.workspaceId) : undefined
  if (!client) return []
  // who does not prepare there has the card's own click, to the plan: no «⋯» for that alone
  if (client.archivedAt !== null || !canPreparePlan(client.myRole)) return []
  const open = { label: t('calendar.plan.open'), icon: 'i-lucide-notebook-pen', to: card.to }
  const prepare = {
    label: t('plan.actions.prepare'),
    icon: 'i-lucide-file-plus-2',
    to: {
      path: org.to(`/spazi/${encodeURIComponent(client.slug)}/post/nuovo`),
      query: { piano: card.id },
    },
  }
  return [[prepare], [open]]
}
// ---- «Elimina» and «Eliminati» (plan 09 Scelta 12): no question, «Annulla» in the notice
const trasher = useTrash()
const trashProblem = ref<string | null>(null)
/** the posts on their way to or from «Eliminati»: not offered again until the server answers */
const trashing = ref(new Set<string>())
const itemsOf = (cards: readonly CalendarCardInfo[]) =>
  cards.flatMap((c) =>
    c.kind === 'post' && c.workspaceId
      ? [{ id: c.id, workspaceId: c.workspaceId, cancelled: c.status === 'cancelled' }]
      : [],
  )
/** the days and the list as the server has them now */
const reread = () => Promise.all([cal.refresh(), cal.reloadDrafts()])
async function trashRun(cards: readonly CalendarCardInfo[], run: () => Promise<unknown>) {
  trashProblem.value = null
  const ids = cards.map((c) => c.id)
  trashing.value = new Set([...trashing.value, ...ids])
  try {
    await run()
    return true
  } catch (e) {
    trashProblem.value = t('trash.failed', { reason: api.failure(e).message })
    return false
  } finally {
    trashing.value = new Set([...trashing.value].filter((id) => !ids.includes(id)))
  }
}
const trashCards = (cards: readonly CalendarCardInfo[]) =>
  trashRun(cards, () => trasher.trash(itemsOf(cards), reread))
const restoreCards = (cards: readonly CalendarCardInfo[]) =>
  trashRun(cards, async () => {
    await trasher.restore(itemsOf(cards))
    await reread()
  })
/** «Elimina per sempre» asks first; «Svuota» too */
const purging = ref<CalendarCardInfo[] | null>(null)
const purgingOpen = computed({
  get: () => purging.value !== null,
  set: (v) => {
    if (!v) purging.value = null
  },
})
const emptying = ref(false)
const purgeBusy = ref(false)
async function purgeNow() {
  const cards = purging.value
  if (!cards) return
  purgeBusy.value = true
  await trashRun(cards, async () => {
    await trasher.purge(itemsOf(cards))
    await reread()
  })
  purgeBusy.value = false
  purging.value = null
}
async function emptyNow() {
  const cards = (draftCards.value ?? []).filter((c) => c.handleable)
  purgeBusy.value = true
  await trashRun(cards, async () => {
    await trasher.empty(itemsOf(cards).map((i) => i.workspaceId))
    await reread()
  })
  purgeBusy.value = false
  emptying.value = false
}
/** A draft has its bin beside the «⋯» (`trash` below); a post in «Eliminati» its two actions. */
function trashActions(card: CalendarCardInfo): DropdownMenuItem[][] {
  if (card.handleable && card.trashed)
    return [
      [
        {
          label: t('trash.restore'),
          icon: 'i-lucide-undo-2',
          onSelect: () => void restoreCards([card]),
        },
        {
          label: t('trash.purge'),
          icon: 'i-lucide-trash-2',
          color: 'error' as const,
          onSelect: () => (purging.value = [card]),
        },
      ],
    ]
  return []
}
provide(CALENDAR_MOVING, {
  ...mover.moving,
  actionsOf: (card: CalendarCardInfo) =>
    card.trashed
      ? trashActions(card)
      : [...mover.moving.actionsOf(card), ...duplicateActions(card), ...planActions(card)],
  trash: (card: CalendarCardInfo) => void trashCards([card]),
})
// the copies show in the calendar once the window closes
watch(
  () => duplicate.open,
  (now) => {
    if (!now) void cal.refresh()
  },
)
const duplicatePath = computed(() =>
  duplicate.client ? `/spazi/${encodeURIComponent(duplicate.client.slug)}` : '',
)

// ---- «In blocco» (plan 09 Task 10): inside a client, for who programs its posts, as the page asks
const bulkTo = computed(() =>
  props.workspace &&
  props.workspace.archivedAt === null &&
  ['owner', 'admin', 'manager', 'publisher'].includes(props.workspace.myRole)
    ? org.to(`/spazi/${encodeURIComponent(props.workspace.slug)}/post/in-blocco`)
    : null,
)

// «Mostra: Post · Piano · Entrambi» (§11.4): offered once the plan has something in the period,
// or while it is narrowed, so it can be put back
const hasPlan = computed(
  () =>
    filters.value.quick !== 'to_prepare' &&
    ((data.value?.entries ?? []).some((e) => e.source === 'plan') || filters.value.show !== 'both'),
)
const showOptions = computed(() => [
  { value: 'both' as const, label: t('calendar.show.both') },
  { value: 'posts' as const, label: t('calendar.show.posts') },
  { value: 'plan' as const, label: t('calendar.show.plan') },
])
const show = computed<CalendarShow>({
  get: () => filters.value.show,
  set: (v) => void cal.setFilters({ show: v }),
})
const showClient = computed(() => props.workspace === null)

// ---- «● N con problema» (pre-1.0 review, 1): only when the days shown have one; a click shows
// only those (the quick filter `with_problem`), another click all of them again
const problems = computed(
  () => [...byDay.value.values()].flat().filter((c) => cardLook(c) === 'alert').length,
)
const problemOnly = computed(() => filters.value.quick === 'with_problem' && !trashView.value)
const problemLabel = computed(() =>
  problems.value > 0
    ? t('calendar.problems', { n: problems.value }, problems.value)
    : t('calendar.quick.with_problem'),
)
/** on a phone the views fill their line; with four, at 13 px as iOS does (pre-1.0 review, 3) */
const viewsClass = computed(() => [
  'max-md:flex max-md:min-w-0 max-md:flex-1 max-md:[&>button]:flex-1',
  views.value.length > 3 ? 'max-md:[&>button]:px-1 max-md:[&>button]:text-[13px]' : '',
])
/** «Filtri, 2 attivi»: the ticks, the state and «Mostra» */
const filterCount = computed(
  () =>
    cal.activeFilters.value +
    (quick.value === 'all' || quick.value === 'trashed' ? 0 : 1) +
    (filters.value.show === 'both' ? 0 : 1),
)

// ---- «Eliminati» from any view, and back to the view it was opened from (in this visit; the
// list after a reload, where no view is known)
const trashFrom = ref<PeriodView | 'grid' | null>(null)
function openTrash() {
  trashFrom.value = chosenView.value === 'list' ? null : chosenView.value
  return cal.setTrash(true)
}
function leaveTrash() {
  const back = trashFrom.value
  trashFrom.value = null
  return back ? cal.setView(back) : cal.setTrash(false)
}

// ---- the «⋯» of the bar (pre-1.0 review, 1): the client's secondary actions, and «Eliminati»
// from every view, which opens the list of the deleted posts
const moreItems = computed<DropdownMenuItem[][]>(() => {
  const actions: DropdownMenuItem[] = [
    ...(props.share
      ? [{ label: t('share.button'), icon: 'i-lucide-share-2', onSelect: () => props.share?.() }]
      : []),
    ...(bulkTo.value
      ? [{ label: t('bulk.title'), icon: 'i-lucide-layers', to: bulkTo.value }]
      : []),
    // the library is a column beside the days: a computer's, and not of the grid
    ...(libraryOffered.value && !grid.value && !phone.value
      ? [
          {
            label: t('calendar.library.title'),
            icon: 'i-lucide-images',
            type: 'checkbox' as const,
            checked: libraryOpen.value,
            onUpdateChecked: (on: boolean) => (libraryOpen.value = on),
          },
        ]
      : []),
  ]
  const trash: DropdownMenuItem[] = trashView.value
    ? []
    : [
        {
          label: t('trash.filter'),
          icon: 'i-lucide-trash-2',
          onSelect: () => void openTrash(),
        },
      ]
  return [actions, trash].filter((g) => g.length > 0)
})

// ---- the states of the read
const loading = computed(() => data.value === null && status.value !== 'error')

// ---- the list (plan 09 Scelta 2): the days read, the drafts without a date, the search
const search = ref('')
const fold = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const matches = (c: CalendarCardInfo) => {
  const q = fold(search.value.trim())
  return q === '' || fold(c.title).includes(q) || fold(c.client).includes(q)
}
const listDays = computed(() =>
  [...byDay.value]
    .filter(([d]) => d >= (data.value?.from ?? period.value.from) && d <= cal.readTo.value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, cards]) => ({ date: d, cards: cards.filter(matches) }))
    .filter((d) => d.cards.length > 0),
)
const draftCards = computed(() =>
  cal.drafts.value ? cal.drafts.value.items.map(cardOf).filter(matches) : null,
)
/**
 * The empty drafts the person may delete: their own, and the others' where they manage posts.
 * The server deletes in the whole client (or in every client) and does not know the filters: so
 * the button is offered only when the list shows that whole set, the number it says included.
 */
const MANAGES = ['owner', 'admin', 'manager']
const wholeDrafts = computed(
  () =>
    cal.activeFilters.value === 0 &&
    filters.value.quick === null &&
    props.profileAccountIds === null &&
    search.value.trim() === '' &&
    cal.drafts.value?.truncated === false,
)
const removableDrafts = computed(() =>
  wholeDrafts.value
    ? (cal.drafts.value?.items ?? []).filter(
        (d) =>
          d.empty &&
          (d.createdBy === org.me.value?.id ||
            MANAGES.includes(clientsById.value.get(d.workspaceId)?.myRole ?? '')),
      )
    : [],
)
const confirmRemove = ref(false)
const removing = ref(false)
const removeFailed = ref<string | null>(null)
const notice = useNotice()
const api = useApi()
async function removeEmpty() {
  removing.value = true
  removeFailed.value = null
  try {
    const others = removableDrafts.value.some((d) => d.createdBy !== org.me.value?.id)
    const n = await cal.removeEmptyDrafts(others)
    confirmRemove.value = false
    notice.show({ message: t('calendar.list.removed', { n }, n) })
  } catch (error) {
    removeFailed.value = api.failure(error).message
  } finally {
    removing.value = false
  }
}
const failed = computed(() => status.value === 'error')
// the days are there and the page runs in the browser: the server draws it with its days
const hydrated = useHydrated()
const nothing = computed(
  () => data.value !== null && status.value === 'success' && byDay.value.size === 0,
)
const narrowed = computed(
  () =>
    cal.activeFilters.value > 0 || filters.value.quick !== null || filters.value.show !== 'both',
)

// ---- the day: in a sheet on a computer; on a phone the month lists the chosen day under it
const phone = ref(false)

const body = useTemplateRef<HTMLElement>('body')
function toFirstPost() {
  const cards = body.value?.querySelectorAll<HTMLElement>('[data-post], [data-plan]') ?? []
  // no card drawn (a filter hides them all): the first day, past the bar all the same
  const first =
    [...cards].find((el) => el.getClientRects().length > 0) ??
    body.value?.querySelector<HTMLElement>('[data-day-open]')
  first?.focus()
  first?.scrollIntoView({ block: 'nearest' })
}
let phoneQuery: MediaQueryList | null = null
const onPhone = () => (phone.value = phoneQuery?.matches ?? false)
onMounted(() => {
  phoneQuery = window.matchMedia('(max-width: 63.99rem)')
  onPhone()
  phoneQuery.addEventListener('change', onPhone)
})
onBeforeUnmount(() => phoneQuery?.removeEventListener('change', onPhone))
const dayOpen = ref(false)
const day = ref<LocalDate | null>(null)
const chosen = ref<LocalDate | null>(null)
/** the day listed under the month on a phone: the one chosen, else today if in the month */
const listedDay = computed<LocalDate | null>(() => {
  const month = date.value.slice(0, 7)
  if (chosen.value?.startsWith(month)) return chosen.value
  return today.value.startsWith(month) ? today.value : null
})
function openDay(d: LocalDate) {
  if (phone.value && view.value === 'month') {
    chosen.value = d
    return
  }
  day.value = d
  dayOpen.value = true
}
const dayCards = computed(() => (day.value ? (byDay.value.get(day.value) ?? []) : []))
const listedCards = computed(() =>
  listedDay.value ? (byDay.value.get(listedDay.value) ?? []) : [],
)
const LISTED = new Intl.DateTimeFormat('it-IT', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const listedTitle = computed(() => {
  if (!listedDay.value) return ''
  const long = LISTED.format(new Date(`${listedDay.value}T00:00:00Z`))
  return listedDay.value === today.value
    ? `${t('calendar.today')}, ${long}`
    : long.charAt(0).toUpperCase() + long.slice(1)
})
</script>

<template>
  <div
    class="md:grid md:items-start md:gap-4"
    :class="libraryOpen && libraryOffered && !grid ? 'md:grid-cols-[minmax(0,1fr)_17rem]' : ''"
  >
    <div v-if="grid && workspace" class="flex min-w-0 flex-col gap-stack">
      <div class="flex items-center gap-2" data-calendar-bar>
        <span class="flex-1 max-md:hidden" />
        <SegmentedFilter
          v-model="chosenView"
          :label="$t('calendar.view.label')"
          :options="views"
          :class="viewsClass"
        />
        <UDropdownMenu v-if="moreItems.length" :items="moreItems" :content="{ align: 'end' }">
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-ellipsis"
            :aria-label="$t('calendar.actions')"
            data-calendar-more
          />
        </UDropdownMenu>
      </div>
      <CalendarGrid
        :workspace="workspace"
        :profiles="profiles"
        :profile-account-ids="profileAccountIds"
      />
    </div>
    <div
      v-else
      ref="body"
      class="flex min-w-0 flex-col gap-stack"
      :data-ready="(hydrated && (data !== null || failed)) || undefined"
    >
      <!-- «Vai ai post» (pre-1.0 review, accessibility 1): past the bar and the days' buttons,
           straight to the first post shown; it shows itself, above the bar, when it gets the
           focus -->
      <button
        v-if="!phone && !trashView && byDay.size > 0"
        type="button"
        class="sr-only self-start focus:not-sr-only focus:inline-flex focus:h-control focus:items-center focus:rounded-control focus:border focus:border-(--app-border-strong) focus:bg-(--app-surface) focus:px-3 focus:font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus)"
        data-skip-posts
        @click="toFirstPost"
      >
        {{ $t('calendar.skipToPosts') }}
      </button>
      <!-- the bar: arrows, period, «Oggi»; the views, «⋯» and «Filtri» at the end (screen 07,
           pre-1.0 review 1). «Eliminati» does not depend on the days: no period there (F5 of the
           stage 9 review) -->
      <div class="flex flex-wrap items-center gap-2" data-calendar-bar>
        <template v-if="!trashView">
          <UButton
            v-if="!quickDays"
            color="neutral"
            variant="outline"
            icon="i-lucide-chevron-left"
            :aria-label="$t(`calendar.prev.${view}`)"
            data-calendar-prev
            @click="cal.step(-1)"
          />
          <UButton
            v-if="!quickDays"
            color="neutral"
            variant="outline"
            icon="i-lucide-chevron-right"
            :aria-label="$t(`calendar.next.${view}`)"
            data-calendar-next
            @click="cal.step(1)"
          />
          <h2
            class="min-w-[9rem] ps-1 text-[14px] leading-5 font-semibold"
            aria-live="polite"
            data-calendar-period
          >
            {{ label }}
          </h2>
          <UButton
            color="neutral"
            variant="outline"
            :disabled="isToday && !route.query['da']"
            data-calendar-today
            @click="cal.toToday()"
            >{{ $t('calendar.today') }}</UButton
          >
        </template>
        <!-- «Eliminati» has no days: the way back to them in their place -->
        <UButton
          v-else
          color="neutral"
          variant="outline"
          icon="i-lucide-arrow-left"
          :aria-label="$t('calendar.trashLeave')"
          data-calendar-trash-leave
          @click="leaveTrash()"
          ><span class="max-md:sr-only">{{ $t('calendar.trashLeave') }}</span></UButton
        >
        <!-- on a phone the views, «⋯» and «Filtri» go to a line of their own -->
        <span
          class="flex-1"
          :class="trashView ? 'max-md:hidden' : 'max-md:h-0 max-md:basis-full'"
        />
        <SegmentedFilter
          v-model="chosenView"
          :label="$t('calendar.view.label')"
          :options="views"
          :class="viewsClass"
        />
        <UDropdownMenu :items="moreItems" :content="{ align: 'end' }">
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-ellipsis"
            :aria-label="$t('calendar.actions')"
            data-calendar-more
          />
        </UDropdownMenu>
        <CalendarFilters
          :filters="filters"
          :clients="clientOptions"
          :accounts="accountOptions"
          :authors="authors"
          :labels="labelOptions"
          :hint="filtersHint"
          :labels-offered="filterClientId !== null"
          :count="filterCount"
          @change="cal.setFilters"
          @clear="cal.clearFilters"
        >
          <fieldset v-if="!trashView" class="grid min-w-0 gap-1" data-filter="quick">
            <legend class="mb-1.5 font-medium">{{ $t('calendar.quick.label') }}</legend>
            <URadioGroup
              v-model="quick"
              :items="quickOptions"
              :ui="{ item: 'min-h-9 items-center max-md:min-h-11' }"
            />
          </fieldset>
          <fieldset v-if="hasPlan" class="grid min-w-0 gap-1" data-filter="show">
            <legend class="mb-1.5 font-medium">{{ $t('calendar.show.label') }}</legend>
            <URadioGroup
              v-model="show"
              :items="showOptions"
              :ui="{ item: 'min-h-9 items-center max-md:min-h-11' }"
            />
          </fieldset>
        </CalendarFilters>
      </div>

      <!-- only what is there: the search of the list, the problems, «Togli i filtri» -->
      <Toolbar
        v-if="view === 'list' || ((problems > 0 || problemOnly || narrowed) && !trashView)"
        class="mb-0"
        data-calendar-toolbar
      >
        <SearchField
          v-if="view === 'list'"
          v-model="search"
          :label="workspace ? $t('calendar.list.searchText') : $t('calendar.list.search')"
          class="max-md:w-auto max-md:min-w-0 max-md:flex-1 md:w-64"
        />
        <UButton
          v-if="!trashView && (problems > 0 || problemOnly)"
          color="neutral"
          :variant="problemOnly ? 'soft' : 'ghost'"
          class="min-h-control"
          :aria-pressed="problemOnly"
          data-calendar-problems
          @click="quick = problemOnly ? 'all' : 'with_problem'"
        >
          <StatusDot tone="danger" :label="problemLabel" />
          <UIcon v-if="problemOnly" name="i-lucide-x" class="size-4" aria-hidden="true" />
        </UButton>
        <UButton
          v-if="narrowed && !trashView"
          color="neutral"
          variant="link"
          class="px-0 underline underline-offset-3"
          data-calendar-clear
          @click="cal.clearFilters()"
          >{{ $t('calendar.filters.clear') }}</UButton
        >
      </Toolbar>

      <LoadFailed v-if="failed && !trashView" :text="$t('calendar.failed')" @retry="cal.reload()" />
      <p
        v-else-if="cal.truncated.value && !trashView"
        class="flex items-center gap-2 text-(--app-text-muted)"
        role="status"
        data-calendar-truncated
      >
        <UIcon name="i-lucide-info" class="size-4 shrink-0" aria-hidden="true" />
        {{ $t('calendar.truncated') }}
      </p>
      <p
        v-else-if="nothing && view !== 'list'"
        class="text-(--app-text-muted)"
        role="status"
        data-calendar-empty
      >
        {{
          filters.quick === 'to_prepare'
            ? $t('calendar.noPlanMatch')
            : narrowed
              ? $t('calendar.noMatch')
              : $t(`calendar.empty.${view}`)
        }}
      </p>

      <p
        v-if="trashProblem"
        role="alert"
        class="flex items-start gap-2 text-(--app-danger)"
        data-trash-problem
      >
        <UIcon name="i-lucide-circle-alert" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {{ trashProblem }}
      </p>
      <p
        v-if="moveProblem"
        role="alert"
        class="flex items-start gap-2 text-(--app-danger)"
        data-calendar-move-problem
      >
        <UIcon name="i-lucide-circle-alert" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {{ moveProblem }}
      </p>

      <CalendarMonth
        v-if="view === 'month' && !failed"
        :days="period.days"
        :month="date.slice(0, 7)"
        :today="today"
        :cards="byDay"
        :show-client="showClient"
        :loading="loading"
        :selected="phone ? listedDay : null"
        @open-day="openDay"
      />
      <!-- on a phone the chosen day is listed under the month, not in a sheet over it -->
      <section
        v-if="view === 'month' && phone && listedDay && !loading"
        :aria-label="listedTitle"
        aria-live="polite"
        data-month-day
      >
        <SectionHead :title="listedTitle" :count="listedCards.length" :level="3">
          <UButton
            v-if="newPostOn(listedDay)"
            :to="newPostOn(listedDay) ?? undefined"
            color="neutral"
            variant="ghost"
            icon="i-lucide-plus"
            class="size-11 justify-center"
            :aria-label="$t('calendar.add', { day: listedTitle })"
            data-day-add
          />
        </SectionHead>
        <p v-if="listedCards.length === 0" class="text-(--app-text-muted)">
          {{ $t('calendar.emptyDay') }}
        </p>
        <ul
          v-else
          class="divide-y divide-(--app-border) overflow-hidden rounded-card border border-(--app-border) bg-(--app-surface)"
        >
          <li v-for="c in listedCards" :key="c.id">
            <CalendarRow :card="c" :show-client="showClient" />
          </li>
        </ul>
      </section>
      <CalendarWeek
        v-if="view === 'week' && !failed"
        :days="period.days"
        :today="today"
        :cards="byDay"
        :show-client="showClient"
        :loading="loading"
        @open-day="openDay"
      />

      <CalendarList
        v-if="view === 'list' && (!failed || trashView)"
        :days="listDays"
        :today="today"
        :drafts="draftCards"
        :drafts-failed="cal.draftsStatus.value === 'error'"
        :drafts-truncated="cal.drafts.value?.truncated ?? false"
        :removable="removableDrafts.length"
        :show-client="showClient"
        :loading="loading"
        :more-status="status === 'pending' ? 'pending' : cal.moreStatus.value"
        :narrowed="narrowed || search.trim() !== ''"
        :trash="trashView"
        :endless="!quickList"
        @more="cal.loadMore()"
        @remove-empty="confirmRemove = true"
        @retry-drafts="cal.reloadDrafts()"
        @trash="trashCards"
        @restore="restoreCards"
        @purge="(cards) => (purging = cards)"
        @empty="emptying = true"
      />
      <UModal
        v-model:open="purgingOpen"
        :title="$t('trash.purgeTitle', { n: purging?.length ?? 0 }, purging?.length ?? 0)"
        :description="$t('trash.purgeText')"
      >
        <template #footer>
          <div class="flex w-full flex-wrap justify-end gap-3">
            <UButton color="neutral" variant="ghost" class="min-h-control" @click="purging = null">
              {{ $t('trash.keep') }}
            </UButton>
            <UButton
              color="error"
              class="min-h-control"
              :loading="purgeBusy"
              data-trash-purge-confirm
              @click="purgeNow()"
            >
              {{ $t('trash.purge') }}
            </UButton>
          </div>
        </template>
      </UModal>
      <UModal
        v-model:open="emptying"
        :title="$t('trash.emptyTitle')"
        :description="$t('trash.emptyText')"
      >
        <template #footer>
          <div class="flex w-full flex-wrap justify-end gap-3">
            <UButton
              color="neutral"
              variant="ghost"
              class="min-h-control"
              @click="emptying = false"
            >
              {{ $t('trash.keep') }}
            </UButton>
            <UButton
              color="error"
              class="min-h-control"
              :loading="purgeBusy"
              data-trash-empty-confirm
              @click="emptyNow()"
            >
              {{ $t('trash.empty') }}
            </UButton>
          </div>
        </template>
      </UModal>
      <UModal
        v-model:open="confirmRemove"
        :title="$t('calendar.list.removeTitle')"
        :description="$t('calendar.list.removeText')"
      >
        <template #body>
          <p class="text-(--app-text-muted)">
            {{
              $t('calendar.list.removeEmpty', { n: removableDrafts.length }, removableDrafts.length)
            }}
          </p>
          <p v-if="removeFailed" role="alert" class="mt-2 text-(--app-danger)">
            {{ removeFailed }}
          </p>
        </template>
        <template #footer>
          <div class="flex w-full flex-wrap justify-end gap-3">
            <UButton
              color="neutral"
              variant="ghost"
              class="min-h-control"
              @click="confirmRemove = false"
            >
              {{ $t('calendar.list.keep') }}
            </UButton>
            <UButton
              color="error"
              class="min-h-control"
              :loading="removing"
              data-drafts-remove-confirm
              @click="removeEmpty()"
            >
              {{ $t('calendar.list.removeOk') }}
            </UButton>
          </div>
        </template>
      </UModal>

      <CalendarDaySheet
        v-model:open="dayOpen"
        :date="day"
        :today="today"
        :cards="dayCards"
        :show-client="showClient"
      />
      <CalendarMoveDialog
        v-model:open="moveDialog.open"
        :post="moveDialog.post"
        :today="today"
        @move="(post, to) => mover.move(post, to)"
      />
      <BulkDuplicateDialog
        v-if="duplicate.client"
        v-model:open="duplicate.open"
        :client="duplicate.client"
        :post-id="duplicate.postId"
        :time="duplicate.time"
        :client-path="duplicatePath"
      />
      <Toast
        v-model:open="moveToast.open"
        :message="moveToast.message"
        :action-label="moveToast.action || undefined"
        @action="mover.runUndo"
      />
    </div>
    <CalendarLibraryPanel
      v-if="libraryOpen && libraryOffered && workspace && !grid"
      :client="workspace"
      class="sticky top-4 max-md:hidden"
      @close="libraryOpen = false"
    />
  </div>
</template>
