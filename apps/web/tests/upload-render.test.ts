import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { UploadPageView } from '@app/application'
import { FEEDWAY_ICON_PNG } from '../server/public-host/share/feedway-mark.js'
import { renderUploadPage } from '../server/public-host/upload/render.js'

// The preview of «Chiedi file al cliente» in a chat (prova 0.20.0, punto 12): the agency's logo,
// as the client's calendar link has, or Feedway's icon without one; never a file of the client.

const paths = {
  base: '/carica/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd',
  origin: 'https://pub.example.it',
}

const view = (over: Partial<UploadPageView> = {}): UploadPageView => ({
  clientName: 'Forno Luce',
  agencyName: 'Studio <Riva>',
  agencyLogo: true,
  fromPanel: true,
  agentName: 'Feedway',
  folderName: null,
  expiresAt: new Date('2026-12-20T17:30:00Z'),
  maxFiles: 50,
  received: [],
  timeZone: 'Europe/Rome',
  limits: { maxImageBytes: 30_000_000, maxVideoBytes: 300_000_000 },
  ...over,
})

const meta = (html: string, property: string) =>
  new RegExp(`<meta property="${property}" content="([^"]*)">`).exec(html)?.[1] ?? null

test("the preview shows the agency's logo, under the link's token", () => {
  const html = renderUploadPage(view(), paths).html
  expect(meta(html, 'og:title')).toBe('Studio &lt;Riva&gt; ti chiede dei file')
  expect(meta(html, 'og:image')).toBe(`https://pub.example.it${paths.base}/logo.webp`)
  expect(meta(html, 'og:image:alt')).toBe('Studio &lt;Riva&gt;')
  expect(meta(html, 'og:url')).toBe(`https://pub.example.it${paths.base}`)
})

test("without the agency's logo, Feedway's icon", () => {
  const html = renderUploadPage(view({ agencyLogo: false }), paths).html
  expect(meta(html, 'og:image')).toBe('https://pub.example.it/share/_/feedway.png')
  expect(meta(html, 'og:image:alt')).toBe('Feedway')
})

test('the link of a chat has the same picture', () => {
  const html = renderUploadPage(view({ fromPanel: false, agentName: 'Claude' }), paths).html
  expect(meta(html, 'og:image')).toBe(`https://pub.example.it${paths.base}/logo.webp`)
})

test('without a public address no picture: a crawler needs a whole address', () => {
  const html = renderUploadPage(view(), { base: paths.base, origin: '' }).html
  expect(meta(html, 'og:image')).toBeNull()
})

test("Feedway's icon is the panel's own", () => {
  const file = readFileSync(new URL('../public/brand/icon-512.png', import.meta.url))
  expect(Buffer.compare(FEEDWAY_ICON_PNG, file)).toBe(0)
})
