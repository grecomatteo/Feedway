import { DEFAULT_PALETTE, palettes, tokenNames } from '@app/ui'
import type { Theme } from '@app/ui'

function declarations(theme: Theme, indent: string): string {
  return tokenNames.map((name) => `${indent}--app-${name}: ${theme[name]};`).join('\n')
}

/**
 * The site's colours: the panel's Feedway tokens, light by default and dark when the device asks
 * for it. The panel switches with the `.dark` class it saves as a preference; the site saves
 * nothing (no cookies, spec §14.5), so it follows `prefers-color-scheme` only.
 */
export function siteThemeCss(): string {
  const { light, dark } = palettes[DEFAULT_PALETTE]
  return [
    '/* Generated from packages/ui by apps/site/shared/theme.test.ts (SITE_THEME_WRITE=1). Do not edit. */',
    '',
    ':root {',
    '  color-scheme: light dark;',
    declarations(light, '  '),
    '}',
    '',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    declarations(dark, '    '),
    '  }',
    '}',
    '',
  ].join('\n')
}
