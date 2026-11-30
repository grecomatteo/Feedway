import { readFileSync, writeFileSync } from 'node:fs'
import { palettes } from '@app/ui'
import { expect, test } from 'vitest'
import { siteThemeCss } from './theme.ts'

const file = new URL('../app/assets/theme.css', import.meta.url)

test('committed theme.css matches the panel tokens', () => {
  if (process.env.SITE_THEME_WRITE === '1') writeFileSync(file, siteThemeCss())
  expect(readFileSync(file, 'utf8')).toBe(siteThemeCss())
})

test('the dark theme only applies when the device asks for it', () => {
  const css = siteThemeCss()
  expect(css).toContain('@media (prefers-color-scheme: dark)')
  expect(css).not.toContain('.dark')
  expect(css).toContain(`--app-bg: ${palettes.feedway.dark.bg};`)
})
