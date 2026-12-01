// Sizes of the new direction (D-81): every control as tall as `--spacing-control` (36 on a
// computer, 44 on a phone), the small button 30. The sizes a page already asks for (md, lg, xl)
// all land on the same height, so the panel has one control size and the small one.
// min-height, so a label that wraps on a narrow phone still fits
const control = 'min-h-control py-1 px-3.5 text-body gap-2'
const field = 'h-control py-0 px-2.5 text-body gap-2 max-md:text-base'
const fieldSizes = { md: { base: field }, lg: { base: field }, xl: { base: field } }

// Menus and lists that open (⋯, selects, comboboxes) are one surface of the panel (review 1/12,
// DESIGN.md «Campi e liste»): the card's radius, border and second shadow; rows as tall as a
// control (44 on a phone); the icon at 16 in the muted ink; the highlighted row a fill with its
// own radius; the chosen option in semibold with its tick in the text colour.
const popup = {
  content: 'min-w-52 rounded-card bg-(--app-surface) ring-(--app-border) shadow-2',
  group: 'p-1.5',
  separator: '-mx-1.5 my-1.5 bg-(--app-border)',
  label: 'px-2.5 pt-2 pb-1 text-caption font-medium text-(--app-text-muted)',
  item: 'items-center before:inset-0 before:rounded-control',
  itemDescription: 'text-detail text-(--app-text-muted)',
}
const row = {
  item: 'min-h-9 px-2.5 py-1.5 text-body gap-2.5 max-md:min-h-11',
  label: 'px-2.5 pt-2 pb-1 text-caption',
  itemLeadingIcon: 'size-4',
  itemTrailingIcon: 'size-4',
}
const listSizes = {
  md: { ...row, base: field, trailingIcon: 'size-4' },
  lg: { ...row, base: field, trailingIcon: 'size-4' },
  xl: { ...row, base: field, trailingIcon: 'size-4' },
}
const quietRow = {
  item: 'text-(--app-text) data-highlighted:not-data-disabled:before:bg-(--app-nav-hover) data-highlighted:before:bg-(--app-nav-hover)',
  itemLeadingIcon: 'text-(--app-text-muted) group-data-highlighted:text-(--app-text)',
}
const chosen = {
  item: 'data-[state=checked]:font-semibold',
  itemTrailingIcon: 'text-(--app-text)',
  trailingIcon: 'text-(--app-text-muted)',
}
// the three slot maps share keys (`item`, `itemTrailingIcon`…): a spread would keep only the
// last one, so their classes are joined
function joinSlots(...maps: Record<string, string>[]) {
  const out: Record<string, string> = {}
  for (const map of maps)
    for (const [key, value] of Object.entries(map))
      out[key] = out[key] ? `${out[key]} ${value}` : value
  return out
}
const list = {
  slots: joinSlots({ base: 'rounded-control' }, popup, chosen, quietRow),
  variants: { size: listSizes },
}

export default defineAppConfig({
  ui: {
    // tailwind-merge has to know the theme's own sizes, radii and shadows: otherwise it takes
    // `text-body` for a colour and drops it, and keeps the library's `rounded-md` beside ours
    tv: {
      twMergeConfig: {
        extend: {
          theme: {
            text: ['title', 'body', 'detail', 'caption'],
            radius: ['control', 'card', 'thumb'],
            shadow: ['1', '2'],
          },
        },
      },
    },
    colors: { primary: 'brand', neutral: 'stone' },
    button: {
      // off at half its colour, as `.btn[disabled]` of base.css (the library's 0.75 looked on)
      slots: {
        base: 'rounded-control font-semibold disabled:opacity-50 aria-disabled:opacity-50',
      },
      variants: {
        size: {
          sm: { base: 'min-h-control-sm py-1 px-2.5 text-detail gap-1.5' },
          md: { base: control },
          lg: { base: control },
          xl: { base: control },
        },
      },
      compoundVariants: [
        // a button with only its icon is a square as tall as the others
        ...(['md', 'lg', 'xl'] as const).map((size) => ({
          size,
          square: true,
          class: 'w-control justify-center p-0',
        })),
        { size: 'sm' as const, square: true, class: 'w-control-sm justify-center p-0' },
        // the palette's label on its accent, and a hover that keeps 4.5:1 (DESIGN.md)
        {
          color: 'primary',
          variant: 'solid',
          class: 'text-(--app-on-brand) hover:bg-(--app-brand-hover) active:bg-(--app-brand-hover)',
        },
        // the plain button: a white surface with a quiet outline and the first shadow
        {
          color: 'neutral',
          variant: 'outline',
          class:
            'bg-(--app-surface) ring-(--app-border-strong) shadow-1 hover:bg-(--app-surface-sunken) active:bg-(--app-surface-sunken)',
        },
        {
          color: 'neutral',
          variant: 'ghost',
          class: 'font-medium hover:bg-(--app-nav-hover) active:bg-(--app-nav-hover)',
        },
      ],
    },
    input: { slots: { base: 'rounded-control' }, variants: { size: fieldSizes } },
    select: list,
    selectMenu: list,
    inputMenu: list,
    dropdownMenu: {
      slots: popup,
      variants: { size: { md: row }, active: { false: quietRow } },
    },
    // ticks, radios and switches in charcoal, never in the accent (D-81)
    checkbox: { defaultVariants: { color: 'neutral' } },
    checkboxGroup: { defaultVariants: { color: 'neutral' } },
    radioGroup: { defaultVariants: { color: 'neutral' } },
    switch: {
      slots: { base: 'data-[state=unchecked]:bg-(--app-field-border)' },
      defaultVariants: { color: 'neutral' },
    },
  },
  icon: {
    // the icons' line of base.css (`svg.ic`): 1.75, a little lighter than Lucide's 2
    customize: (content: string) => content.replaceAll('stroke-width="2"', 'stroke-width="1.75"'),
  },
})
