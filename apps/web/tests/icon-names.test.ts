import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// The icons are drawn from the client bundle only (`icon.provider: 'none'` in nuxt.config.ts),
// and the bundle holds the names its scan finds as written in `app/**`. A name built at run time,
// written only outside `app/`, or not in the Lucide set has no drawing: on a page it is a square
// of the text colour (plan 12 Task 1, hypothesis 1 of the black icons, D-148 I).

const ROOT = new URL('../../../', import.meta.url).pathname
const APP = join(ROOT, 'apps/web/app')
const PACKAGES = join(ROOT, 'packages')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'dist') return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.(ts|vue)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : []
  })
}

const NAME = /\bi-lucide-([a-z0-9]+(?:-[a-z0-9]+)*)/g

function namesIn(files: string[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const file of files)
    for (const [, name] of readFileSync(file, 'utf8').matchAll(NAME))
      if (name && !found.has(name)) found.set(name, file)
  return found
}

const lucide = createRequire(join(ROOT, 'apps/web/package.json'))(
  '@iconify-json/lucide/icons.json',
) as { icons: Record<string, unknown>; aliases?: Record<string, unknown> }

const appFiles = sources(APP)
const inApp = namesIn(appFiles)
const inPackages = namesIn(sources(PACKAGES))

test('the scan finds icon names in the panel', () => {
  expect(inApp.size).toBeGreaterThan(50)
})

test('every icon name of the panel and of the packages it reads is a Lucide icon', () => {
  const unknown = [...inApp, ...inPackages]
    .filter(([name]) => !(name in lucide.icons) && !(name in (lucide.aliases ?? {})))
    .map(([name, file]) => `${name} (${file.replace(ROOT, '')})`)
  expect(unknown).toEqual([])
})

test('an icon named in a package is also written in app/, where the bundle scan looks', () => {
  const missing = [...inPackages]
    .filter(([name]) => !inApp.has(name))
    .map(([name, file]) => `${name} (${file.replace(ROOT, '')})`)
  expect(missing).toEqual([])
})

test('no icon name is built at run time', () => {
  const built = [...appFiles, ...sources(PACKAGES)].filter((file) =>
    /i-lucide-\$\{|['"`]i-lucide-['"`]\s*\+/.test(readFileSync(file, 'utf8')),
  )
  expect(built.map((file) => file.replace(ROOT, ''))).toEqual([])
})
