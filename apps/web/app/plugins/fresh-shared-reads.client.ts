/**
 * After hydration, a read shared by several parts of a page (the clients, `sharedRead`) must
 * never fall back to what the server drew at the first load. Nuxt 4 keeps that first answer on
 * the entry (`_initialCachedData`) and hands it to every part that mounts while another part's
 * request is still on its way: after «Nuovo cliente» the client's page then got the list of the
 * first load, without the new client, and said «Questo cliente non esiste» until a reload
 * (prova 0.19.0). Once hydrated, the entries forget it, so a later part waits for the request.
 * clients.spec.ts («a client just created opens at the first click») guards it on Nuxt updates.
 */
export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.hook('app:suspense:resolve', () => {
    for (const entry of Object.values(nuxtApp._asyncData)) {
      if (entry) (entry as { _initialCachedData?: unknown })._initialCachedData = undefined
    }
  })
})
