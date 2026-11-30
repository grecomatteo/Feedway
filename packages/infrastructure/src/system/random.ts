import { randomBytes } from 'node:crypto'
import type { RandomSource } from '@app/application'

export const systemRandom: RandomSource = {
  bytes: (length) => new Uint8Array(randomBytes(length)),
}
