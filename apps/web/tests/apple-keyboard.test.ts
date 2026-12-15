import { expect, test } from 'vitest'
import { isAppleTouch, liftAboveKeyboard } from '../app/utils/apple-keyboard.js'

// The keyboard of an iPhone (prova 0.20.0, punto 17): Safari proposes the home address on a
// field with its spellchecker on, and its bar covered «Inserisci» and the counter at the foot of
// the post's text.

test('an iPhone, and an iPad that says it is a Mac, are Apple touch screens; a Mac is not', () => {
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
  const mac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15'
  const android =
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36'
  expect(isAppleTouch({ userAgent: iphone, maxTouchPoints: 5 })).toBe(true)
  expect(isAppleTouch({ userAgent: mac, maxTouchPoints: 5 })).toBe(true)
  expect(isAppleTouch({ userAgent: mac, maxTouchPoints: 0 })).toBe(false)
  expect(isAppleTouch({ userAgent: android, maxTouchPoints: 5 })).toBe(false)
})

test('the foot of the box under the keyboard: the page goes up just enough, with a margin', () => {
  // visible area 0–400 (the keyboard takes the rest); the box 200–430
  expect(liftAboveKeyboard({ top: 200, bottom: 430 }, { offsetTop: 0, height: 400 })).toBe(42)
  // the visible area already scrolled by Safari
  expect(liftAboveKeyboard({ top: 300, bottom: 530 }, { offsetTop: 100, height: 400 })).toBe(42)
})

test('a box already in view stays where it is', () => {
  expect(liftAboveKeyboard({ top: 100, bottom: 300 }, { offsetTop: 0, height: 400 })).toBe(0)
})

test('a box taller than the visible area is left to Safari, which follows the cursor', () => {
  expect(liftAboveKeyboard({ top: 50, bottom: 600 }, { offsetTop: 0, height: 400 })).toBe(0)
})

test('never more than brings the top of the box to the top of the visible area', () => {
  expect(liftAboveKeyboard({ top: 20, bottom: 405 }, { offsetTop: 0, height: 400 })).toBe(17)
})
