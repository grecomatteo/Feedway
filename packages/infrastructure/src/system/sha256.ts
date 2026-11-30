import { createHash } from 'node:crypto'
import type { NewSha256 } from '@app/application'

export const newSha256: NewSha256 = () => {
  const hash = createHash('sha256')
  return {
    update(bytes) {
      hash.update(bytes)
    },
    hex: () => hash.digest('hex'),
  }
}
