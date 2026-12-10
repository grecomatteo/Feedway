import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { PRODUCT_NAME } from '@app/config/product'
import { UPLOAD_PART_MAX_BYTES } from '@app/contracts'

/**
 * «Sei senza rete» is a static file: nuxt-security never sees it, so its policy is written here,
 * with its one style block allowed by its hash (the ZAP scan of the 0.19.0 test).
 */
function offlinePagePolicy(): string {
  const html = readFileSync(new URL('./public/offline.html', import.meta.url), 'utf8')
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(
    (m) =>
      `'sha256-${createHash('sha256')
        .update(m[1] ?? '')
        .digest('base64')}'`,
  )
  return [
    "default-src 'none'",
    "img-src 'self'",
    "font-src 'self'",
    `style-src ${styles.join(' ')}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  devtools: { enabled: false },
  modules: ['@nuxt/ui', '@nuxtjs/i18n', 'nuxt-security', '@vite-pwa/nuxt'],
  css: ['~/assets/main.css'],
  // on every page, the error page included (it replaces app.vue)
  app: {
    head: {
      htmlAttrs: { lang: 'it' },
      // the brand kit's icons (04-Web/head-snippet.html)
      link: [
        { rel: 'icon', href: '/brand/favicon.ico', sizes: '16x16 32x32 48x48' },
        { rel: 'icon', href: '/brand/favicon.svg', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', href: '/brand/apple-touch-icon.png' },
        // with the cookies: behind Cloudflare Access a request without them is stopped, and the
        // app could not be installed (ADR 029)
        { rel: 'manifest', href: '/manifest.webmanifest', crossorigin: 'use-credentials' },
      ],
      meta: [
        { name: 'theme-color', content: '#FF762E' },
        // the preview of a panel address sent in a chat (2.2.8): the same on every page, so a
        // page's title (a client's name) never travels with the link
        { property: 'og:site_name', content: PRODUCT_NAME },
        { property: 'og:type', content: 'website' },
        { property: 'og:title', content: PRODUCT_NAME },
        {
          property: 'og:description',
          content: 'Il pannello dell’agenzia per i post Instagram e Facebook dei clienti.',
        },
      ],
    },
  },
  colorMode: {
    preference: 'system',
    fallback: 'light',
    // 'dark' class on <html>, theme kept in a cookie so the server renders the right theme
    classSuffix: '',
    storage: 'cookie',
    storageKey: 'theme',
    // THEME_COOKIE_MAX_AGE_SECONDS: the privacy notice states this duration
    cookieAttrs: { 'max-age': '31536000', path: '/' },
  },
  i18n: {
    defaultLocale: 'it',
    strategy: 'no_prefix',
    locales: [{ code: 'it', language: 'it-IT', file: 'it.json', name: 'Italiano' }],
    // one language: no `i18n_redirected` cookie to remember it (security review 1.0, 9.1)
    detectBrowserLanguage: false,
  },
  icon: {
    provider: 'none',
    // composables name icons too (the agency menu), so they are scanned with the components
    clientBundle: {
      scan: {
        globInclude: ['app/**/*.{vue,ts}'],
        globExclude: ['node_modules', 'dist', '.output', '.nuxt', 'tests'],
      },
    },
  },
  // The panel installs as an app, with a service worker of ours (plan 10, Task 8, choice 11):
  // service-worker/rules.ts says what it keeps, never a page or an answer with data.
  pwa: {
    // our own worker in TypeScript, bundled with the list of the build's files (injectManifest)
    strategies: 'buildSW',
    buildSW: {
      swSrc: 'service-worker/sw.ts',
      globPatterns: ['_nuxt/**/*.{js,css}', 'fonts/*.ttf', 'brand/*.svg', 'offline.html'],
      // the module adds Nuxt's version check (builds/): it always comes from the network
      manifestTransforms: [
        (entries) => ({
          manifest: entries.filter((entry) => !entry.url.startsWith('_nuxt/builds/')),
          warnings: [],
        }),
      ],
    },
    filename: 'sw.js',
    // a new version waits for «Ricarica» (AppUpdateNotice)
    registerType: 'prompt',
    injectRegister: false,
    includeManifestIcons: false,
    includeManifest: false,
    client: { registerPlugin: true, installPrompt: 'feedway:install-dismissed' },
    // the brand kit's manifest (04-Web): same id and scope, so an app already on the Home screen
    // stays the same app
    manifest: {
      id: '/',
      name: 'Feedway',
      short_name: 'Feedway',
      lang: 'it',
      // the way in: signed in, it goes straight to the agency (2.2.1)
      start_url: '/accedi',
      scope: '/',
      display: 'standalone',
      theme_color: '#FF762E',
      background_color: '#FAF9F6',
      icons: [
        { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        {
          src: '/brand/maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
      // «Condividi verso Feedway» from Android's gallery (Task 9): the service worker takes it
      share_target: {
        action: '/condividi',
        method: 'POST',
        enctype: 'multipart/form-data',
        params: { files: [{ name: 'files', accept: ['image/*', 'video/*'] }] },
      },
    },
  },
  telemetry: false,
  nitro: {
    // the panel's files are sent compressed (gzip and brotli made at build time): nothing in front
    // of the server compresses them, and on a slow phone the bytes are the LCP (plan 11 Task 7)
    compressPublicAssets: true,
    errorHandler: fileURLToPath(new URL('./server/error.ts', import.meta.url)),
    // workspace packages are TypeScript sources: bundle them instead of importing them at runtime
    externals: {
      inline: [/^@app\//],
      // the HEIC decoder is loaded by path inside a worker thread: the tracer cannot see it
      traceInclude: [
        createRequire(new URL('../../packages/infrastructure/', import.meta.url)).resolve(
          'libheif-js/wasm-bundle.js',
        ),
      ],
    },
  },
  routeRules: {
    // the panel is never indexed (spec §16.1), static files and error pages included; the
    // public host sets its own (server/public-host). Static files are served before
    // nuxt-security's headers, so they get the same resource policy here (the ZAP scan, plan 11)
    '/**': {
      headers: {
        'x-robots-tag': 'noindex, nofollow',
        'cross-origin-resource-policy': 'same-origin',
      },
    },
    // a Web Worker started by a page with COEP needs the same policy on its script, or Chrome
    // refuses to run it (the sha-256 of the upload, plan 04 Task 13)
    '/_nuxt/**': { headers: { 'cross-origin-embedder-policy': 'credentialless' } },
    '/offline.html': {
      headers: {
        'content-security-policy': offlinePagePolicy(),
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
      },
    },
    // the print of a client and of the plan (plan 10 Task 7) is written by the module of the
    // client's link and sets its own policy: only its styles and its one script, by their hash.
    // Only these two shapes; `stampa` is a reserved slug, so no agency's panel lives under it
    '/stampa/*/*': { security: { headers: { contentSecurityPolicy: false } } },
    '/stampa/*/*/piano': { security: { headers: { contentSecurityPolicy: false } } },
    // the pieces of an upload (plan 04 Task 9): up to 20 MiB each, read as a stream by their
    // route, which checks each piece's exact size; the margin only covers a declared length
    '/api/v1/orgs/*/workspaces/*/uploads/*/parts/*': {
      security: {
        requestSizeLimiter: { maxRequestSizeInBytes: UPLOAD_PART_MAX_BYTES + 64 * 1024 },
      },
    },
  },
  security: {
    nonce: true,
    // same origin only: no cross-origin reader is ever allowed (the default allowed the build
    // machine's dev URL)
    corsHandler: false,
    headers: {
      // HSTS depends on PANEL_URL, which is only known at runtime: see server/middleware/01.hsts.ts
      strictTransportSecurity: false,
      xFrameOptions: 'DENY',
      contentSecurityPolicy: {
        'default-src': ["'self'"],
        'script-src': ["'self'", "'nonce-{{nonce}}'", "'strict-dynamic'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        // nothing from Meta: the clients' pictures are Feedway's own copies (plan 04 Task 4)
        'img-src': ["'self'", 'data:', 'blob:'],
        // a video chosen for upload plays from the computer before it is sent (spec §11.1, §15.3)
        'media-src': ["'self'", 'blob:'],
        // the sha-256 of the pieces is counted in a worker of ours (plan 04 Task 13)
        'worker-src': ["'self'"],
        'connect-src': ["'self'"],
        'font-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'none'"],
        'form-action': ["'self'"],
        'object-src': ["'none'"],
        'upgrade-insecure-requests': false,
      },
      xContentTypeOptions: 'nosniff',
      referrerPolicy: 'same-origin',
      permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
    },
    // Off: it counts in memory per process and trusts the first X-Forwarded-For entry, which the
    // client writes. Our database-backed limits (PgRateLimiter) guard login and public routes.
    rateLimiter: false,
    // Off (ADR 018): it refused valid input that looks like HTML (a sender "Name <address>", a
    // password with angle brackets) and protects nothing that output encoding does not.
    xssValidator: false,
  },
})
