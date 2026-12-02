/** The zone, when the runtime knows it; null otherwise. */
export function knownZone(zone: string | null | undefined): string | null {
  if (!zone) return null
  try {
    return new Intl.DateTimeFormat('it-IT', { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

/** How far the browser's clock may be from the server's before the page follows the browser. */
const CLOCK_GAP_MS = 60_000

/**
 * «Now» and the zone of the days, for a page the server draws with its data (plan 11 Task 7).
 * The server's moment travels with the page, so the browser draws the same days while it takes
 * over; a page opened later in the browser counts from its own moment. The zone is the person's
 * (their account), else the browser's: the server does not know the browser's, so it draws in the
 * agency's, and the browser moves to its own once it runs (only a person without a zone of their
 * own, whose browser is in another zone, sees the days change).
 */
export function usePanelMoment() {
  const org = useOrganization()
  const nuxtApp = useNuxtApp()
  const moment = useState<string>('panel-moment', () => new Date().toISOString())
  const browserZone = useState<string | null>('panel-browser-zone', () => null)
  const readBrowser = () => {
    browserZone.value = knownZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
  }
  if (import.meta.client && !nuxtApp.isHydrating) {
    moment.value = new Date().toISOString()
    readBrowser()
  }
  // while the browser takes over it draws what the server drew; once it has, its own zone, and
  // its own clock when it is more than a minute away from the server's (as before the server drew
  // these pages, the browser's moment is the page's). Not before: until then the reads answer
  // with what the server read
  onNuxtReady(() => {
    readBrowser()
    const own = new Date()
    if (Math.abs(own.getTime() - Date.parse(moment.value)) > CLOCK_GAP_MS)
      moment.value = own.toISOString()
  })
  const zone = computed(
    () =>
      knownZone(org.me.value?.timezone) ??
      browserZone.value ??
      knownZone(org.organization.value?.timezone) ??
      'Europe/Rome',
  )
  return { now: computed(() => new Date(moment.value)), zone }
}
