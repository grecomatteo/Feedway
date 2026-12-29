import { expect, test } from 'vitest'
import { barStepsAside, isAppleTouch, liftAboveKeyboard } from '../app/utils/apple-keyboard.js'

// The keyboard of an iPhone (prova 0.20.0, punto 17): its bar covered «Inserisci» and the
// counter at the foot of the post's text.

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

// The bar with «Programma» at the foot of the editor on a phone (prova 0.21.0, D.2.2): the focus
// leaves the field before the keyboard has gone, and the bar came back for a frame in the middle
// of the page, at the keyboard's height.
test('writing with the keyboard open, the bar steps aside', () => {
  expect(barStepsAside({ writing: true, wasAside: false, tallest: 800, height: 460 })).toBe(true)
})

test('writing with no keyboard on screen (a computer, a phone emulated) keeps the bar', () => {
  expect(barStepsAside({ writing: true, wasAside: false, tallest: 800, height: 800 })).toBe(false)
})

test('the focus gone and the keyboard still closing: the bar stays aside', () => {
  expect(barStepsAside({ writing: false, wasAside: true, tallest: 800, height: 460 })).toBe(true)
})

test('the keyboard gone: the bar is back', () => {
  expect(barStepsAside({ writing: false, wasAside: true, tallest: 800, height: 800 })).toBe(false)
})

test('a low visible area with no field written never hides a bar that was there', () => {
  expect(barStepsAside({ writing: false, wasAside: false, tallest: 800, height: 460 })).toBe(false)
})

test('past the time for the keyboard to go, the focus alone counts again', () => {
  expect(
    barStepsAside({ writing: false, wasAside: true, tallest: 800, height: 460, settled: true }),
  ).toBe(false)
})
