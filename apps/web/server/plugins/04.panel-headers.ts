/**
 * Headers every answer of the panel carries, its static files too: these are served before any
 * middleware and before nuxt-security, so the ZAP scan of the 0.19.0 test found `/_nuxt/` and
 * `/brand/` without them. HSTS depends on PANEL_URL, only known at runtime; the permissions are
 * the same nuxt-security writes on the pages.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    // this hook runs before 00.request-id waits for the start: a request in the first seconds
    // goes without HSTS (the browser keeps it from an earlier answer), never with an error
    if (depsIfReady()?.config.panelUrl.protocol === 'https:') {
      setResponseHeader(event, 'strict-transport-security', 'max-age=31536000; includeSubDomains')
    }
    setResponseHeader(event, 'permissions-policy', PANEL_PERMISSIONS_POLICY)
  })
})
