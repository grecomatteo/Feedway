import type { CalendarEntry, CalendarPost } from '@app/contracts'
import {
  addDays,
  localDateOf,
  parseCalendarQuery,
  quickFilter,
  toCalendarQuery,
  type CalendarFilters,
  type CalendarQuery,
  type LocalDate,
  type QuickFilter,
} from '@app/domain'
import { LIST_PAGE, periodOf, phoneHint, shiftDate, type PeriodView } from '~/utils/calendar'

export type CalendarPostRow = CalendarPost & { marks: string[]; markTitle?: string | null }

interface CalendarResponse {
  timeZone: string
  from: LocalDate
  to: LocalDate
  posts: CalendarPostRow[]
  entries: CalendarEntry[]
  truncated: boolean
}

interface DraftsResponse {
  timeZone: string
  items: CalendarPost[]
  truncated: boolean
}

/** What the server read for the page it drew, with the request it answers. */
interface ServerRead {
  key: string
  data: CalendarResponse | DraftsResponse | null
  status: 'idle' | 'pending' | 'success' | 'error'
}
type FirstRead = Partial<Record<'days' | 'drafts', ServerRead>>

/**
 * The view without one in the address: the month on a computer, the list under 1024 px (§11.4).
 * The server does not know the screen: it guesses from the browser's hints (a phone asks for the
 * phone's site), and the browser keeps that guess while it takes over the page, then reads its own
 * width once. A later page reads the width at once.
 */
function useCalendarFallback() {
  const nuxtApp = useNuxtApp()
  const narrow = () => window.matchMedia('(max-width: 63.99rem)').matches
  const guess = useState<PeriodView>('calendar-fallback', () => {
    if (import.meta.client) return narrow() ? 'list' : 'month'
    const headers = useRequestHeaders(['sec-ch-ua-mobile', 'user-agent'])
    return phoneHint(headers['sec-ch-ua-mobile'], headers['user-agent']) ? 'list' : 'month'
  })
  if (import.meta.client && !nuxtApp.isHydrating) guess.value = narrow() ? 'list' : 'month'
  onMounted(() => {
    guess.value = narrow() ? 'list' : 'month'
  })
  return guess
}

/** The views of a period; «griglia» is the fourth, inside a client only (plan 09 Scelta 10). */
const DRAWN: readonly PeriodView[] = ['month', 'week', 'list']

/**
 * The calendar of the page (spec §11.4, plan 09 Task 3): view, day and filters live in the
 * address (`?vista=settimana&da=2026-11-19&stato=programmato`, the domain's words), so a copied
 * link opens the same calendar and a reload keeps it. The period is read with one request
 * (`GET …/calendar`, at most 42 days); while the next one is on its way the page keeps the last,
 * so moving from month to month does not flash empty.
 *
 * `scope` is the context (§14.6): a client, and a profile's accounts within it.
 */
export function useCalendar(scope: {
  workspaceId: Ref<string | null>
  accountIds: Ref<readonly string[] | null>
  /** the context is known (the clients and the profile read): before, no read */
  ready: Ref<boolean>
}) {
  const route = useRoute()
  const router = useRouter()
  const org = useOrganization()
  const api = useApi()

  const nuxtApp = useNuxtApp()
  // the server's own reads go with the browser's cookie
  const fetcher = import.meta.server ? useRequestFetch() : $fetch
  const timeZone = computed(() => org.organization.value?.timezone ?? 'Europe/Rome')
  // «oggi» of the agency (D-58), counted again when the tab comes back on another day; the
  // server's moment while the browser takes over the page the server drew (plan 11 Task 7)
  const moment = usePanelMoment().now
  const now = ref(moment.value)
  watch(moment, (at) => (now.value = at))
  const today = computed(() => localDateOf(now.value, timeZone.value))
  const wake = () => {
    if (document.visibilityState === 'visible') now.value = new Date()
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', wake)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', wake)
  })

  const query = computed<CalendarQuery>(() => parseCalendarQuery(route.query))
  // the month on a computer, the list under 1024 px (§11.4); read once, as the page opens
  const fallback = useCalendarFallback()
  const view = computed<PeriodView>(() => {
    const asked = query.value.view
    return asked && (DRAWN as readonly string[]).includes(asked)
      ? (asked as PeriodView)
      : fallback.value
  })
  /**
   * Instagram's grid instead of a period (plan 09 Task 12): only inside a client; in «Tutti i
   * clienti» the address's «griglia» opens the usual view. The grid reads its own, so the
   * calendar's reads wait while it is shown.
   */
  const grid = computed(() => scope.workspaceId.value !== null && query.value.view === 'grid')
  const quickToday = computed(
    () => query.value.filters.quick === 'today' || query.value.filters.quick === 'this_week',
  )
  // «Oggi» and «Questa settimana» are about today's days: a day in the address does not move them
  const date = computed<LocalDate>(() =>
    quickToday.value ? today.value : (query.value.date ?? today.value),
  )
  const period = computed(() => periodOf(view.value, date.value))
  /**
   * The filters that apply in this context: the clients only in «Tutti i clienti»; profiles,
   * authors and labels only for one client, the context's or the only one chosen in «Tutti i
   * clienti», where their choices are offered. A filter left in the address by the other context
   * (the selector keeps it), or by a client no longer chosen, is neither read nor counted.
   */
  const filters = computed<CalendarFilters>(() => {
    const f = query.value.filters
    if (scope.workspaceId.value) return { ...f, workspaceIds: [] }
    return f.workspaceIds.length === 1 ? f : { ...f, accountIds: [], authorIds: [], labelIds: [] }
  })
  /** the one client the filters are about: the context's, or the only one chosen */
  const filterClientId = computed(
    () =>
      scope.workspaceId.value ??
      (filters.value.workspaceIds.length === 1 ? (filters.value.workspaceIds[0] ?? null) : null),
  )

  /**
   * «Eliminati» (plan 09 Scelta 12): a filter of the list, `?eliminati=1` in the address, which
   * shows the client's deleted posts instead of the days. The panel's word, not the domain's: the
   * server reads it as `trashed=1` of the drafts.
   */
  const trashView = computed(
    () => !grid.value && view.value === 'list' && route.query['eliminati'] === '1',
  )

  /**
   * The address with these changes; the context (`spazio`, `profilo`) stays, and «Eliminati»
   * while the view stays the list, unless `trash` says otherwise.
   */
  function go(change: Partial<CalendarQuery>, replace = false, trash?: boolean) {
    const next: CalendarQuery = { ...query.value, ...change }
    // today needs no date in the address: «Oggi» gives a link that stays on the day it is opened
    if (next.date === today.value) next.date = null
    const { spazio, profilo } = route.query
    const context: Record<string, string> = {}
    if (typeof spazio === 'string') context['spazio'] = spazio
    if (typeof profilo === 'string') context['profilo'] = profilo
    if (trash ?? (trashView.value && change.view === undefined)) context['eliminati'] = '1'
    const to = { path: route.path, query: { ...context, ...toCalendarQuery(next) } }
    return replace ? router.replace(to) : router.push(to)
  }
  const setView = (v: PeriodView | 'grid') => go({ view: v })
  /**
   * «Eliminati» on or off; on, the quick filters (about dated posts) are put away and the view
   * becomes the list, from whichever view it is asked (pre-1.0 review, 1): a new step back then
   */
  const setTrash = (on: boolean) => {
    const inList = !grid.value && view.value === 'list'
    return go(
      on ? { view: 'list', filters: { ...filters.value, quick: null } } : {},
      !on || inList,
      on,
    )
  }
  const step = (by: -1 | 1) => go({ date: shiftDate(view.value, date.value, by) })
  const toToday = () => go({ date: null })
  const setFilters = (change: Partial<CalendarFilters>) =>
    go({ filters: { ...filters.value, ...change } }, true)
  /**
   * A quick filter: «Oggi» and «Questa settimana» are about today's days, so they also bring the
   * period back to today (a month ahead would show nothing).
   */
  const setQuick = (quick: QuickFilter | null) =>
    go(
      {
        filters: { ...filters.value, quick },
        ...(quick === 'today' || quick === 'this_week' ? { date: null } : {}),
      },
      true,
    )
  /** «Oggi» and «Questa settimana»: their days are the whole of what is read, no more pages */
  const quickDays = computed(() => {
    const q = filters.value.quick
    return q === 'today' || q === 'this_week' ? quickFilter(q, now.value, timeZone.value) : null
  })
  const clearFilters = () =>
    go(
      {
        filters: {
          ...filters.value,
          workspaceIds: [],
          accountIds: [],
          platforms: [],
          types: [],
          statuses: [],
          authorIds: [],
          labelIds: [],
          quick: null,
          show: 'both',
        },
      },
      true,
    )

  // ---- the read: the address in the API's English names
  /** The filters in the API's names, without the period: the drafts are read with these. */
  const filterQuery = computed(() => {
    const f = filters.value
    const q: Record<string, string> = {}
    const list = (key: string, values: readonly string[]) => {
      if (values.length > 0) q[key] = values.join(',')
    }
    if (scope.workspaceId.value) q['workspaceId'] = scope.workspaceId.value
    else list('workspaceIds', f.workspaceIds)
    // a profile of the context narrows to its accounts, within the ones chosen in the filter
    const own = scope.accountIds.value
    const picked = own ? f.accountIds.filter((a) => own.includes(a)) : f.accountIds
    list('accountIds', own && picked.length === 0 ? own : picked)
    list('platforms', f.platforms)
    list('types', f.types)
    list('statuses', f.statuses)
    list('authorIds', f.authorIds)
    list('labelIds', f.labelIds)
    return q
  })
  const apiQuery = computed(() => {
    const f = filters.value
    // «Oggi» and «Questa settimana» are the days of the browser's today in the agency's zone, the
    // same «oggi» as the rest of the page (D-58): read as those days, the whole week with its
    // Monday in the list too. The other quick filters go to the server with the period
    const days = quickDays.value
    const q: Record<string, string> = {
      ...filterQuery.value,
      from: days?.from ?? period.value.from,
      to: days?.to ?? period.value.to,
    }
    if (f.quick && !days) q['quick'] = f.quick
    if (f.show !== 'both') q['show'] = f.show
    return q
  })

  const data = ref<CalendarResponse | null>(null)
  const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle')
  /** the list's pages after the first, read with «Mostra altri» */
  const more = ref<CalendarResponse[]>([])
  const moreStatus = ref<'idle' | 'pending' | 'error'>('idle')
  let running: AbortController | null = null
  /**
   * The first read of the page the server drew goes with it (plan 11 Task 7): the browser draws
   * the same days as it takes over, without reading them again. Any later page reads its own.
   */
  const first = useState<FirstRead | null>('calendar-first-read', () => null)
  if (import.meta.client && !nuxtApp.isHydrating) first.value = null
  function fromServer(what: 'days' | 'drafts', key: string) {
    const read = first.value?.[what]
    if (!import.meta.client || !nuxtApp.isHydrating || read?.key !== key) return null
    return read
  }
  const remember = (what: 'days' | 'drafts', read: ServerRead) => {
    if (import.meta.server) first.value = { ...first.value, [what]: read }
  }
  async function load() {
    const key = JSON.stringify(apiQuery.value)
    const drawn = fromServer('days', key)
    if (drawn) {
      data.value = drawn.data as CalendarResponse | null
      status.value = drawn.status
      return
    }
    running?.abort()
    const mine = new AbortController()
    running = mine
    status.value = 'pending'
    moreStatus.value = 'idle'
    try {
      const res = await fetcher<CalendarResponse>(org.api('/calendar'), {
        query: apiQuery.value,
        signal: mine.signal,
      })
      if (running !== mine) return
      data.value = res
      more.value = []
      status.value = 'success'
    } catch {
      if (running !== mine) return
      status.value = 'error'
    }
    remember('days', { key, data: data.value, status: status.value })
  }
  /**
   * The days shown read again in place, after a move: the period and every page of «Mostra
   * altri», without the skeleton and without cutting the list back to its first page. If the
   * read fails, what is shown stays; a new period or new filters replace it as usual.
   */
  async function refresh() {
    if (import.meta.server) return
    const shown = data.value
    if (!shown || status.value === 'pending') return load()
    const mine = running
    const key = JSON.stringify(apiQuery.value)
    const ranges = [shown, ...more.value].map((page) => ({ from: page.from, to: page.to }))
    try {
      const pages = await Promise.all(
        ranges.map((range) =>
          $fetch<CalendarResponse>(org.api('/calendar'), {
            query: { ...apiQuery.value, ...range },
            ...(mine ? { signal: mine.signal } : {}),
          }),
        ),
      )
      // a new read, a new period or a page added meanwhile: theirs is the newer picture
      if (running !== mine || key !== JSON.stringify(apiQuery.value)) return
      const [first, ...rest] = pages
      if (!first || more.value.length !== rest.length) return
      data.value = first
      more.value = rest
    } catch {
      // the days drawn stay as they are; the next read brings the server's
    }
  }
  /** «Mostra altri» of the list: the next 42 days, under the ones shown. */
  async function loadMore() {
    const last = more.value.at(-1) ?? data.value
    // not while a new period is read: the page would follow days that are being replaced
    if (!last || moreStatus.value === 'pending' || status.value === 'pending') return
    const mine = running
    moreStatus.value = 'pending'
    try {
      const res = await $fetch<CalendarResponse>(org.api('/calendar'), {
        query: { ...apiQuery.value, from: addDays(last.to, 1), to: addDays(last.to, LIST_PAGE) },
        ...(mine ? { signal: mine.signal } : {}),
      })
      if (running !== mine || (more.value.at(-1) ?? data.value) !== last) return
      more.value = [...more.value, res]
      moreStatus.value = 'idle'
    } catch {
      if (running !== mine) return
      moreStatus.value = 'error'
    }
  }
  // the context first: «Tutti i clienti» would be read for nothing while the client is unknown;
  // «Eliminati» shows no days
  const waiting = computed(() => !scope.ready.value || grid.value)
  const daysWaiting = computed(() => waiting.value || trashView.value)
  /** the server draws the page once its reads have answered */
  const serverReads: Promise<void>[] = []
  watch(
    () => (daysWaiting.value ? null : JSON.stringify(apiQuery.value)),
    (key) => {
      if (key === null) return
      const read = load()
      if (import.meta.server) serverReads.push(read)
    },
    { immediate: true },
  )
  onBeforeUnmount(() => running?.abort())

  // ---- the list's drafts without a date (plan 09 Scelta 2): a read of their own, with the
  // filters and without a period; a quick filter is about dated posts, and leaves them out
  const wantsDrafts = computed(
    () => !grid.value && view.value === 'list' && (filters.value.quick === null || trashView.value),
  )
  const drafts = ref<DraftsResponse | null>(null)
  const draftsStatus = ref<'idle' | 'pending' | 'success' | 'error'>('idle')
  let draftsRunning: AbortController | null = null
  let draftsOfTrash = false
  async function loadDrafts() {
    draftsRunning?.abort()
    if (!wantsDrafts.value) {
      drafts.value = null
      draftsStatus.value = 'idle'
      return
    }
    const query = trashView.value ? { ...filterQuery.value, trashed: '1' } : filterQuery.value
    const key = JSON.stringify(query)
    const drawn = fromServer('drafts', key)
    if (drawn) {
      draftsOfTrash = trashView.value
      drafts.value = drawn.data as DraftsResponse | null
      draftsStatus.value = drawn.status
      return
    }
    // the drafts are not shown as «Eliminati» while those are read, nor the other way round
    if (draftsOfTrash !== trashView.value) {
      drafts.value = null
      draftsOfTrash = trashView.value
    }
    const mine = new AbortController()
    draftsRunning = mine
    draftsStatus.value = 'pending'
    try {
      const res = await fetcher<DraftsResponse>(org.api('/calendar/drafts'), {
        query,
        signal: mine.signal,
      })
      if (draftsRunning !== mine) return
      drafts.value = res
      draftsStatus.value = 'success'
    } catch {
      if (draftsRunning !== mine) return
      draftsStatus.value = 'error'
    }
    remember('drafts', { key, data: drafts.value, status: draftsStatus.value })
  }
  watch(
    () =>
      waiting.value
        ? null
        : `${String(wantsDrafts.value)} ${String(trashView.value)} ${JSON.stringify(filterQuery.value)}`,
    (key) => {
      if (key === null) return
      const read = loadDrafts()
      if (import.meta.server) serverReads.push(read)
    },
    { immediate: true },
  )
  if (import.meta.server) onServerPrefetch(() => Promise.all(serverReads))
  onBeforeUnmount(() => draftsRunning?.abort())
  // posts changed elsewhere (the undo of the editor's «Elimina»): what is shown is read again
  watch(usePostsRevision(), () => {
    if (!daysWaiting.value) void refresh()
    if (!waiting.value) void loadDrafts()
  })

  /**
   * «Elimina le bozze vuote»: one's own, and with `all` the others' where the person manages the
   * posts of others (the server checks each one). Gives how many went.
   */
  async function removeEmptyDrafts(all: boolean): Promise<number> {
    const res = await api.call<{ deleted: number }>(
      'POST',
      org.api('/calendar/drafts/delete-empty'),
      { ...(scope.workspaceId.value ? { workspaceId: scope.workspaceId.value } : {}), all },
    )
    await loadDrafts()
    return res.deleted
  }

  /**
   * A change of a post drawn at once, before the next read (a move, plan 09 Task 4): in the
   * period read and in the list's pages. The next read puts the server's in its place.
   */
  function patchPost(id: string, change: Partial<CalendarPostRow>) {
    const patch = (list: CalendarPostRow[]) =>
      list.map((p) => (p.id === id ? { ...p, ...change } : p))
    if (data.value) data.value = { ...data.value, posts: patch(data.value.posts) }
    more.value = more.value.map((page) => ({ ...page, posts: patch(page.posts) }))
  }

  /** The posts of the period shown (the last read until the next arrives), with the list's pages. */
  const posts = computed(() => [
    ...(data.value?.posts ?? []),
    ...more.value.flatMap((page) => page.posts),
  ])
  /** the last day read: the list's «Mostra altri» goes on from the day after */
  /** the entries (the plan's contents) of the period and of the pages added by «Mostra altri» */
  const entries = computed(() => [
    ...(data.value?.entries ?? []),
    ...more.value.flatMap((page) => page.entries),
  ])
  const readTo = computed(() => more.value.at(-1)?.to ?? data.value?.to ?? period.value.to)
  const truncated = computed(
    () => (data.value?.truncated ?? false) || more.value.some((page) => page.truncated),
  )
  const activeFilters = computed(() => {
    const f = filters.value
    return (
      f.workspaceIds.length +
      f.accountIds.length +
      f.platforms.length +
      f.types.length +
      f.statuses.length +
      f.authorIds.length +
      f.labelIds.length
    )
  })

  return {
    today,
    timeZone,
    view,
    grid,
    date,
    period,
    filters,
    filterClientId,
    activeFilters,
    data,
    posts,
    status,
    truncated,
    entries,
    readTo,
    loadMore,
    moreStatus,
    drafts,
    draftsStatus,
    trashView,
    setTrash,
    reloadDrafts: loadDrafts,
    removeEmptyDrafts,
    reload: load,
    refresh,
    patchPost,
    setView,
    step,
    toToday,
    setFilters,
    setQuick,
    quickDays,
    clearFilters,
  }
}
