/** The part of the Nuxt app the read looks at. */
interface ReadCache {
  isHydrating?: boolean
  payload: { data: Record<string, unknown> }
  static: { data: Record<string, unknown> }
}

/**
 * The options of a read that several parts of a page ask for (the clients, «Da sistemare»). On
 * the server it is made once per page and every part gets that answer, instead of one read each
 * that cancels the one before (plan 11 Task 7). In the browser, Nuxt's own rules.
 */
// T is the answer's type, which the caller knows and Nuxt's options need
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function sharedRead<T>() {
  return {
    dedupe: import.meta.server ? ('defer' as const) : ('cancel' as const),
    getCachedData: (key: string, nuxtApp: ReadCache, context: { cause: string }) => {
      const cache = import.meta.server || nuxtApp.isHydrating ? nuxtApp.payload : nuxtApp.static
      if (import.meta.server && context.cause !== 'initial') return undefined
      return cache.data[key] as T | undefined
    },
  }
}
