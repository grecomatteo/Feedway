import type { LocationQuery } from 'vue-router'
import { newPostQuery, parseNewPostQuery } from '~/utils/new-post-address'

/**
 * «Nuovo post» from «Tutti i clienti» (spec §11.11, revisione 1.0, 13): the post is always of one
 * client, so the window «Per quale cliente?» asks for it over the page the person is on, not a
 * page of its own. Every way in still goes to `…/post/nuovo` (the sidebar, the + of the phone bar,
 * the + of a day of the calendar, an old link): the agency's shell stops that move and opens the
 * window, with what the post starts with (day, time, files, type, profile) kept for the editor.
 * Opened as the first page, `…/post/nuovo` shows the same window itself.
 */
export function useNewPostChooser() {
  const org = useOrganization()
  const { data, status, refresh } = useWorkspaces()
  const open = useState('new-post-chooser-open', () => false)
  const start = useState<LocationQuery>('new-post-chooser-start', () => ({}))

  /** the clients the person writes posts in */
  const usable = computed(() =>
    (data.value?.items ?? []).filter((w) => w.archivedAt === null && w.myRole !== 'viewer'),
  )
  const clients = computed(() => usable.value.map((workspace) => ({ workspace })))

  function editorOf(slug: string, query: LocationQuery = start.value) {
    const profilo = query['profilo']
    return {
      path: org.to(`/spazi/${encodeURIComponent(slug)}/post/nuovo`),
      query: {
        ...newPostQuery(parseNewPostQuery(query)),
        ...(typeof profilo === 'string' ? { profilo } : {}),
      },
    }
  }
  function ask(query: LocationQuery) {
    start.value = query
    open.value = true
  }
  const route = useRoute()
  async function choose(slug: string) {
    open.value = false
    // from the page `…/post/nuovo` the editor takes its place: «Indietro» goes past it
    const onChooser = route.path.replace(/\/$/, '') === org.to('/post/nuovo')
    await navigateTo(editorOf(slug), { replace: onChooser })
  }
  return { open, usable, clients, status, refresh, ask, choose, editorOf }
}
