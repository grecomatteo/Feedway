import type { WorkspaceView } from '~/composables/useOrganization'

/**
 * What needs a hand in a client, read from «Da sistemare» of «Oggi» (the same read, redesign R3):
 * a post that did not go out (the red dot, plan 07 Scelta 8, D-87.3), else its profiles' link,
 * worst first, else a post paused or with a problem, else a file not prepared (amber). The dot of
 * the client selector and of the window «Per quale cliente?» (revisione 1.0, 12 e 13).
 */
export type ClientProblem =
  'notOut' | 'reconnect' | 'inactive' | 'error' | 'warning' | 'paused' | 'postProblem' | 'media'

export function useClientProblem() {
  const issues = useAgendaIssues()
  return (w: Pick<WorkspaceView, 'id'>): ClientProblem | null => {
    const items = issues.data.value?.items ?? []
    const own = items.filter((i) => i.workspaceId === w.id)
    const posts = clientPostTrouble(items, w.id)
    if (posts?.status === 'notOut') return 'notOut'
    const links = own.flatMap((i) => (i.kind === 'profile' ? [i.link] : []))
    const link = (['reconnect', 'inactive', 'error', 'warning'] as const).find((l) =>
      links.includes(l),
    )
    if (link) return link
    if (posts) return posts.status === 'paused' ? 'paused' : 'postProblem'
    return own.length > 0 ? 'media' : null
  }
}
