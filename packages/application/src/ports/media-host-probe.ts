/** One public address of the host Meta downloads the files from, and whether it answered. */
export interface MediaHostAddress {
  address: string
  ok: boolean
}

/**
 * Every public address of the files' host, asked one by one (ADR 029): with several of them, one
 * that is down is hidden from who asks the name once, and not from Meta. An empty list: the name
 * leads nowhere. null: it could not be asked, which says nothing of the host.
 */
export interface MediaHostProbe {
  measure(): Promise<readonly MediaHostAddress[] | null>
}
