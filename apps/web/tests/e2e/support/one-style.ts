import type { Page } from '@playwright/test'

export interface StyleFound {
  page: string
  rule: string
  impact: null
  targets: string[]
}

/**
 * The rules of DESIGN.md «Regole per tipo di elemento» that a page can be measured on. They hold
 * on every page, so they are read on each page `a11y-pages` opens instead of once per screen:
 * - one accent button on the screen, the panel's «Nuovo post» included;
 * - the panel's buttons 36 high, 30 in rows and section titles (a phone has its own 44);
 * - a coloured box only inside a window;
 * - a grey sentence is 13 or 12;
 * - the expected state is not written;
 * - the link beside a section title is «Tutti i …».
 * Not measured: buttons over 44 (tiles, cards), coloured shapes up to 24, grey text outside a
 * paragraph, links drawn as buttons.
 */
export async function oneStyle(
  page: Page,
  name: string,
  { phone }: { phone: boolean },
): Promise<StyleFound[]> {
  const found = await page.evaluate((phone) => {
    const out: { rule: string; target: string }[] = []
    const probe = document.createElement('span')
    document.body.append(probe)
    const colour = (token: string) => {
      probe.style.color = `var(${token})`
      return getComputedStyle(probe).color
    }
    const brand = colour('--app-brand')
    const muted = colour('--app-text-muted')
    const soft = ['--app-warning-soft', '--app-danger-soft', '--app-success-soft'].map(colour)
    probe.remove()

    const panel = document.querySelector('[data-page-shell]') !== null
    const shown = (el: Element) => {
      const box = el.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) return false
      const style = getComputedStyle(el)
      return style.visibility !== 'hidden' && style.opacity !== '0'
    }
    const say = (el: Element) =>
      `${el.tagName.toLowerCase()} «${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)}»`
    const add = (rule: string, el: Element) => out.push({ rule, target: say(el) })
    const all = (selector: string) => Array.from(document.querySelectorAll(selector)).filter(shown)

    // `data-accent` marks today in a calendar, which is not an action
    const accent = all('a, button').filter(
      (el) => getComputedStyle(el).backgroundColor === brand && !el.closest('[data-accent]'),
    )
    if (accent.length > 1) for (const el of accent) add('one-accent', el)

    if (panel && !phone)
      for (const el of all('main [data-slot="base"]:is(a, button):not([role])')) {
        const style = getComputedStyle(el)
        const height = Math.round(el.getBoundingClientRect().height)
        const lines = height > 44
        const drawn = style.boxShadow !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)'
        if (drawn && !lines && height !== 36 && height !== 30) add(`button-${String(height)}`, el)
      }

    for (const el of all('main *'))
      if (
        !el.closest('[role="dialog"]') &&
        soft.includes(getComputedStyle(el).backgroundColor) &&
        el.getBoundingClientRect().height > 24
      )
        add('coloured-box', el)

    for (const el of all('main p')) {
      const style = getComputedStyle(el)
      const size = Math.round(parseFloat(style.fontSize))
      if (style.color === muted && size !== 13 && size !== 12) add(`grey-${String(size)}`, el)
    }

    for (const el of all('main [data-tone]'))
      if (/^(Collegat[oa]|Attiv[oa]|Funziona)$/.test(el.textContent.trim()))
        add('expected-state', el)

    for (const el of all('main [data-section-head] a:not([data-slot])'))
      if (!/^Tutt[ie] /.test(el.textContent.trim())) add('section-link', el)
    return out
  }, phone)
  const byRule = new Map<string, string[]>()
  for (const { rule, target } of found) byRule.set(rule, [...(byRule.get(rule) ?? []), target])
  return [...byRule].map(([rule, targets]) => ({ page: name, rule, impact: null, targets }))
}
