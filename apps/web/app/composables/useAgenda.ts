import type { AgendaIssue, AgendaPost, ClientActivity, DraftToFinish } from '@app/contracts'

/**
 * «Da sistemare» of the whole agency (redesign R3), read once and shared: the page «Oggi», the
 * count beside «Oggi» in the sidebar and the dot of the client selector say the same thing. The
 * page narrows it to the client of the selector on its own; the server never shows a client the
 * person does not see. Counted from the browser's moment at each read, as the page.
 */
export function useAgendaIssues() {
  const org = useOrganization()
  return useFetch<{ items: AgendaIssue[] }>(() => org.api('/agenda/issues'), {
    key: () => `agenda-issues-${org.slug.value}`,
    // read at every fetch: the sidebar registers this read first, and a later refresh (the page,
    // «Riprova») must count from its own moment, not from when the panel opened
    query: {
      get from() {
        return new Date().toISOString()
      },
    },
    // drawn by the server too: the sidebar's count is there from the first paint (plan 11 Task 7)
    ...sharedRead<{ items: AgendaIssue[] }>(),
    lazy: true,
    immediate: org.active.value,
    // right after «Elimina account» no agency is left: nothing to ask
    enabled: () => org.slug.value !== '',
  })
}

/** The issues of one client, or of every client («Tutti i clienti»). */
export function issuesOf(items: readonly AgendaIssue[], workspaceId: string | null) {
  return workspaceId === null ? [...items] : items.filter((i) => i.workspaceId === workspaceId)
}

/**
 * The reads of «Oggi»: the seven days from today, the drafts to finish and the clients'
 * activity, for the client of the selector or for all of them. The server reads them and draws
 * the page with them (plan 11 Task 7): the days are those of the person's zone (usePanelMoment).
 */
export function useAgenda(workspaceId: Ref<string | null>) {
  const org = useOrganization()
  const { now, zone } = usePanelMoment()
  // the seven days from today: the days already gone are not «free» (D-102.9)
  const from = computed(() => dayStart(now.value, 0, zone.value))
  const to = computed(() => dayStart(now.value, 7, zone.value))
  const narrowed = () => (workspaceId.value === null ? {} : { workspaceId: workspaceId.value })
  const key = (what: string) => `agenda-${what}-${org.slug.value}-${workspaceId.value ?? 'all'}`

  const agenda = useFetch<{ items: AgendaPost[] }>(() => org.api('/agenda'), {
    key: () => key('posts'),
    query: computed(() => ({
      from: from.value.toISOString(),
      to: to.value.toISOString(),
      ...narrowed(),
    })),
    lazy: true,
  })
  const drafts = useFetch<{ items: DraftToFinish[]; total: number }>(
    () => org.api('/agenda/drafts'),
    {
      key: () => key('drafts'),
      query: computed(() => ({ limit: 3, ...narrowed() })),
      lazy: true,
    },
  )
  const clients = useClientActivity(now, { server: true })
  return { now, zone, from, agenda, drafts, clients }
}

/**
 * For every client the person sees with some posts: how many go out from `now`, the next one and
 * the latest change (D-88.7). «Oggi» and «Clienti» share it; a client without posts is not there.
 * «Oggi» has the server read it (`server`); «Clienti» reads it in the browser.
 */
export function useClientActivity(
  now: MaybeRefOrGetter<Date> = new Date(),
  opts: { server?: boolean } = {},
) {
  const org = useOrganization()
  return useFetch<{ items: ClientActivity[] }>(() => org.api('/agenda/clients'), {
    key: () => `agenda-clients-${org.slug.value}`,
    query: computed(() => ({ from: toValue(now).toISOString() })),
    server: opts.server ?? false,
    lazy: true,
  })
}
