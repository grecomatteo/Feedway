import { describe, expect, it } from 'vitest'
import { cacheName, routeOf } from './rules.ts'

const origin = 'https://feedway.example.ts.net'
const get = (path: string, mode: RequestMode = 'cors') => ({
  url: `${origin}${path}`,
  method: 'GET',
  mode,
})

describe('what the service worker answers from its cache', () => {
  it('serves the fingerprinted build files, the fonts and the logo from the cache', () => {
    expect(routeOf(get('/_nuxt/entry.B1x9aZ.js'), origin)).toBe('static')
    expect(routeOf(get('/_nuxt/entry.C2k1.css'), origin)).toBe('static')
    expect(routeOf(get('/fonts/Sora-Variable.ttf'), origin)).toBe('static')
    expect(routeOf(get('/brand/feedway-horizontal-carbone.svg'), origin)).toBe('static')
  })

  it('asks the network for the build manifest, whose name does not change between versions', () => {
    expect(routeOf(get('/_nuxt/builds/latest.json'), origin)).toBe('pass')
    expect(routeOf(get('/_nuxt/builds/meta/0a1b.json'), origin)).toBe('pass')
  })

  it('never caches data: API answers, media, avatars, other origins, writes', () => {
    for (const path of [
      '/api/v1/me',
      '/api/auth/get-session',
      '/m/0193/thumbnail.jpg',
      '/manifest.webmanifest',
      '/sw.js',
    ])
      expect(routeOf(get(path), origin), path).toBe('pass')
    expect(routeOf({ ...get('/_nuxt/entry.js'), method: 'POST' }, origin)).toBe('pass')
    const elsewhere = { ...get('/_nuxt/entry.js'), url: 'https://cdn.example/_nuxt/entry.js' }
    expect(routeOf(elsewhere, origin)).toBe('pass')
  })

  it('sends pages to the network, with the offline page only when it is unreachable', () => {
    expect(routeOf(get('/acme/oggi', 'navigate'), origin)).toBe('page')
    expect(routeOf(get('/_nuxt/entry.js', 'navigate'), origin)).toBe('page')
  })
})

describe('a share from Android', () => {
  it('is the only request the worker takes in place of the server', () => {
    const share = { ...get('/condividi', 'navigate'), method: 'POST' }
    expect(routeOf(share, origin)).toBe('share')
    expect(routeOf(get('/condividi', 'navigate'), origin)).toBe('page')
    expect(routeOf({ ...get('/acme/condividi', 'navigate'), method: 'POST' }, origin)).toBe('pass')
  })
})

describe('the cache of a version', () => {
  it('changes name when any file of the build changes, so a new version never reads old files', () => {
    const a = cacheName([
      { url: '/_nuxt/a.js', revision: null },
      { url: '/offline.html', revision: '1' },
    ])
    const b = cacheName([
      { url: '/_nuxt/a.js', revision: null },
      { url: '/offline.html', revision: '2' },
    ])
    expect(a).toMatch(/^feedway-static-/)
    expect(a).not.toBe(b)
    expect(
      cacheName([
        { url: '/offline.html', revision: '1' },
        { url: '/_nuxt/a.js', revision: null },
      ]),
    ).toBe(a)
  })
})
