import { expect, test } from 'vitest'
import { contrastRatio, perceptualDistance } from './contrast.js'

test('contrast of black on white is 21', () => {
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1)
})

test('contrast of a colour with itself is 1', () => {
  expect(contrastRatio('#FF762E', '#FF762E')).toBeCloseTo(1, 5)
})

test('perceptual distance of a colour with itself is 0, of black and white 1', () => {
  expect(perceptualDistance('#FF762E', '#FF762E')).toBeCloseTo(0, 5)
  expect(perceptualDistance('#000000', '#FFFFFF')).toBeCloseTo(1, 2)
})
