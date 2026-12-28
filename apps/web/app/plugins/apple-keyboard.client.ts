import {
  HOLDS_FOCUS,
  KEEPS_KEYBOARD,
  KEYBOARD_BOX,
  TAP_SLOP,
  TYPING_FIELD,
  isAppleTouch,
  liftAboveKeyboard,
} from '~/utils/apple-keyboard'

/**
 * The keyboard of an iPhone or iPad (prova 0.20.0, punti 17 e 18; Matteo, 14/12: «Niente app
 * per ora»). iOS keeps its bar above the keyboard for a website; three things make it less in
 * the way, on Apple's touch screens only:
 *
 * 1. The field being written stays above the keyboard: Safari brings the cursor into view, and
 *    its bar covered «Inserisci» and the counter at the foot of the post's text. A field's box
 *    is its `[data-keyboard-box]`, or the field itself; fields of a dialog are left to Safari.
 * 2. A tap outside a field, on nothing that acts, closes the keyboard, as in an app.
 * 3. A tap on what keeps the keyboard (`[data-keeps-keyboard]`, «Inserisci» and «Aggiungi», or a
 *    menu opened from one) leaves the focus in the field: Safari moves it on the press, and the
 *    keyboard closed under «Inserisci» (prova 0.21.0, D.2.3).
 *
 * Until 0.21.1 every field also got `spellcheck="false"`, to keep the home address away: on the
 * iPhone the address still came, and the keyboard stopped correcting the post's text (prova
 * 0.21.0, C.5.1–C.5.3). WebKit turns `spellcheck="false"` into a keyboard with no spell checking
 * (`UITextSpellCheckingTypeNo` in `WKContentViewInteraction.mm`). The address is still open
 * (docs/decisioni-aperte.md): `/account/prova-tastiera` tries the candidates side by side.
 */
export default defineNuxtPlugin((nuxtApp) => {
  if (!isAppleTouch(navigator)) return
  nuxtApp.hook('app:mounted', () => {
    keepAboveKeyboard()
    closeOnTapOutside()
    holdFocusOnPress()
  })
})

/** Fixed above the page: scrolling the window would not move their fields. */
const IN_OVERLAY = '[role="dialog"], [role="alertdialog"]'

const writing = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && el.matches(TYPING_FIELD)

/** Point 1: when the keyboard opens or changes height, the field's box goes above it. */
function keepAboveKeyboard() {
  const view = window.visualViewport
  if (!view) return
  let frame = 0
  const lift = () => {
    cancelAnimationFrame(frame)
    // after Safari's own scroll to the cursor
    frame = requestAnimationFrame(() => {
      const field = document.activeElement
      // a pinch or Safari's zoom on focus is no keyboard; a dialog is fixed, the page behind it
      // would scroll instead of the field (review of #487)
      if (!writing(field) || view.scale !== 1 || field.closest(IN_OVERLAY)) return
      const box = (field.closest(KEYBOARD_BOX) ?? field).getBoundingClientRect()
      const by = liftAboveKeyboard(box, view)
      if (by > 0) window.scrollBy({ top: by, behavior: 'smooth' })
    })
  }
  view.addEventListener('resize', lift)
  document.addEventListener('focusin', () => setTimeout(lift, 300))
}

/** Point 2: a tap (not a scroll) outside the field, on nothing that acts, closes the keyboard. */
function closeOnTapOutside() {
  let start: { x: number; y: number } | null = null
  document.addEventListener(
    'touchstart',
    (event) => {
      const touch = event.touches[0]
      start = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
    },
    { passive: true },
  )
  document.addEventListener(
    'touchend',
    (event) => {
      const touch = event.changedTouches[0]
      const from = start
      start = null
      if (!from || !touch) return
      if (Math.hypot(touch.clientX - from.x, touch.clientY - from.y) > TAP_SLOP) return
      const field = document.activeElement
      if (!writing(field)) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest(KEEPS_KEYBOARD)) return
      // the foot of the field's own box («Inserisci», the counter) is the field's
      if (target && field.closest(KEYBOARD_BOX)?.contains(target)) return
      field.blur()
    },
    { passive: true },
  )
}

/**
 * Point 3: the press on a button moves the focus off the field, and the keyboard closes. Held
 * back, the button still gets its click: «Inserisci» opens its menu, «Aggiungi» adds the note.
 */
function holdFocusOnPress() {
  document.addEventListener('mousedown', (event) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target?.closest(HOLDS_FOCUS) || target.closest(TYPING_FIELD)) return
    if (writing(document.activeElement)) event.preventDefault()
  })
}
