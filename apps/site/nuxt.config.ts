// The public site (ADR 013): pages generated at build time, no server, no cookies, no third-party
// requests. It imports only @app/ui (tokens) and @app/config (product name).
const siteUrl = (process.env.SITE_URL ?? 'https://feedway.pages.dev').replace(/\/$/, '')

export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  devtools: { enabled: false },
  telemetry: false,
  modules: ['@nuxtjs/i18n'],
  // Texts in i18n/locales (spec §14.5). Italian at the root; English, when it comes, under /en/
  // with hreflang. No browser detection: it would set a cookie, and the site sets none.
  i18n: {
    defaultLocale: 'it',
    strategy: 'prefix_except_default',
    detectBrowserLanguage: false,
    baseUrl: siteUrl,
    locales: [{ code: 'it', language: 'it-IT', file: 'it.json', name: 'Italiano' }],
    // the texts travel in the page itself: no request before the page answers to clicks. All of
    // them, since the form shows some only in the browser (errors, «Invio in corso…»)
    experimental: { preload: true, stripMessagesPayload: false },
  },
  runtimeConfig: { public: { siteUrl } },
  css: ['~/assets/site.css', '~/assets/landing.css'],
  app: {
    head: {
      link: [
        { rel: 'icon', href: '/brand/favicon.ico', sizes: '16x16 32x32 48x48' },
        { rel: 'icon', href: '/brand/favicon.svg', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', href: '/brand/apple-touch-icon.png' },
        {
          rel: 'preload',
          href: '/fonts/Sora-Variable.ttf',
          as: 'font',
          type: 'font/ttf',
          crossorigin: '',
        },
      ],
      meta: [{ name: 'theme-color', content: '#FF762E' }],
    },
  },
  features: { inlineStyles: true },
  experimental: { payloadExtraction: false },
  nitro: {
    prerender: {
      crawlLinks: true,
      routes: [
        '/',
        '/privacy',
        '/cancellazione-dati',
        '/termini',
        '/richiedi-una-demo/inviata',
        '/richiedi-una-demo/non-inviata',
        '/richiedi-una-demo/da-correggere',
        '/404',
      ],
    },
    externals: { inline: [/^@app\//] },
  },
})
