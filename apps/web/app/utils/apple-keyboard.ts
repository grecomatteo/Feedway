/**
 * The keyboard of an iPhone or iPad in the web app (prova 0.20.0, punti 17 e 18; Matteo:
 * «Niente app per ora»). iOS keeps its bar above the keyboard for a website, and no attribute
 * hides it; what the panel can do is in `plugins/apple-keyboard.client.ts`.
 */

/** An iPhone, or an iPad: one says it is a Mac, and only its touch screen gives it away. */
export function isAppleTouch(nav: { userAgent: string; maxTouchPoints: number }): boolean {
  return (
    /iPhone|iPad|iPod/.test(nav.userAgent) ||
    (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
  )
}

/** Space left between the foot of the field and the bar of the keyboard, in CSS pixels. */
export const KEYBOARD_MARGIN = 12

/**
 * How far to scroll the page so the foot of the field being written (the post's text with
 * «Inserisci» and its counter) shows above the keyboard: Safari brings the cursor into view and
 * no more, and its bar covered the rest. 0 when the foot shows already, or when the field is
 * taller than what the keyboard leaves (Safari follows the cursor there); never past the top of
 * the field. `box` from `getBoundingClientRect`, `view` from `visualViewport`.
 */
export function liftAboveKeyboard(
  box: { top: number; bottom: number },
  view: { offsetTop: number; height: number },
  margin = KEYBOARD_MARGIN,
): number {
  if (box.bottom - box.top + margin > view.height) return 0
  const need = box.bottom + margin - (view.offsetTop + view.height)
  if (need <= 0) return 0
  return Math.max(0, Math.min(need, box.top - view.offsetTop))
}

/** The fields iOS opens a keyboard for: what the panel writes in. */
export const TYPING_FIELD =
  'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"], [contenteditable="true"]'

/**
 * What a tap may land on without closing the keyboard: the fields, and whatever acts (a button
 * next to the field, «Inserisci», a menu, a link). A tap anywhere else closes it, as in an app.
 */
export const KEEPS_KEYBOARD = `${TYPING_FIELD}, button, a[href], label, select, summary, [role="button"], [role="menuitem"], [role="option"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [role="listbox"], [role="menu"], [data-keeps-keyboard]`

/** A finger that moved this much scrolled the page: it was no tap. */
export const TAP_SLOP = 10

/** The box to keep above the keyboard: the field's own `[data-keyboard-box]`, or the field. */
export const KEYBOARD_BOX = '[data-keyboard-box]'

/**
 * What a press leaves the focus in the field for, so the keyboard stays open: a button marked
 * `[data-keeps-keyboard]` («Inserisci», «Aggiungi» of the notes) and a menu opened from one.
 */
export const HOLDS_FOCUS = '[data-keeps-keyboard], [role="menu"]'

/** The visible area this much lower than the tallest seen at its width: a keyboard is open. */
export const KEYBOARD_MIN_HEIGHT = 120

/**
 * Whether the bar at the foot of the editor steps aside for the keyboard: a field has the focus
 * and the visible area is lower than the tallest seen. Once aside it stays so until the area is
 * tall again, even with no field focused: the focus leaves before the keyboard has gone, and the
 * bar came back for a frame in the middle of the page, at the keyboard's height (prova 0.21.0,
 * D.2.2). `settled`: the time for the keyboard to go is over, the focus alone counts again.
 */
export function barStepsAside(state: {
  writing: boolean
  wasAside: boolean
  tallest: number
  height: number
  settled?: boolean
}): boolean {
  const low = state.tallest - state.height > KEYBOARD_MIN_HEIGHT
  return low && (state.writing || (state.wasAside && !state.settled))
}
