/** What the panel may ask the device for: nothing; the value nuxt-security writes on the pages. */
export const PANEL_PERMISSIONS_POLICY =
  'camera=(), display-capture=(), fullscreen=(), geolocation=(), microphone=()'

/** The methods a page or a static file answers; `/api` routes declare their own. */
export const PAGE_METHODS = ['GET', 'HEAD'] as const
