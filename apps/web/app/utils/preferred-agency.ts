// Which agency a new connection or a new token proposes (prova 0.16.0, nota 9): the one this
// tab was in, else the last one opened on this device, else the person's last one, else the
// first that allows it. The server keeps one «last agency» per person: another device (or a
// browser used by someone helping) changes it, so this device remembers its own.

const KEY = 'feedway:last-agency'

/** The agency last opened on this device; null when the browser keeps nothing. */
export function deviceAgency(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function rememberDeviceAgency(slug: string | null): void {
  try {
    if (slug) localStorage.setItem(KEY, slug)
    else localStorage.removeItem(KEY)
  } catch {
    // a browser that keeps nothing proposes the person's last agency
  }
}

/** The first agency of `list` named by `slugs`, in order; else the first of the list. */
export function preferredAgency<T extends { slug: string }>(
  list: readonly T[],
  slugs: readonly (string | null | undefined)[],
): T | undefined {
  for (const slug of slugs) {
    const found = slug ? list.find((a) => a.slug === slug) : undefined
    if (found) return found
  }
  return list[0]
}
