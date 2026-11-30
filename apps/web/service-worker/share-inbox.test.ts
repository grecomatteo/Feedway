import { describe, expect, it } from 'vitest'
import { isFresh, pickShared, SHARE_LIMIT, SHARE_MAX_BYTES, SHARE_TTL_MS } from './share-inbox.ts'

const file = (name: string, type: string) => new File(['x'], name, { type })

describe('the files shared to Feedway', () => {
  it('keeps the photos and videos, up to the 20 of an upload, and counts the rest', () => {
    const photos = Array.from({ length: 22 }, (_, i) => file(`p${String(i)}.jpg`, 'image/jpeg'))
    const shared = [file('note.pdf', 'application/pdf'), file('clip.mp4', 'video/mp4'), ...photos]
    const picked = pickShared(shared)
    expect(picked.files).toHaveLength(SHARE_LIMIT)
    expect(picked.files[0]?.name).toBe('clip.mp4')
    expect(picked.files.every((f) => /^(image|video)\//.test(f.type))).toBe(true)
    // the PDF, and the photos past the twentieth file
    expect(picked.dropped).toBe(1 + 3)
  })

  it('leaves out what would pass the bytes a share may keep', () => {
    const big = (name: string) =>
      Object.defineProperty(file(name, 'video/mp4'), 'size', { value: SHARE_MAX_BYTES / 2 + 1 })
    const picked = pickShared([big('a.mp4'), big('b.mp4'), file('c.jpg', 'image/jpeg')])
    expect(picked.files.map((f) => f.name)).toEqual(['a.mp4', 'c.jpg'])
    expect(picked.dropped).toBe(1)
  })

  it('stays in the browser for 30 minutes, then is gone', () => {
    const createdAt = 1_000_000
    expect(isFresh({ createdAt }, createdAt + SHARE_TTL_MS - 1)).toBe(true)
    expect(isFresh({ createdAt }, createdAt + SHARE_TTL_MS)).toBe(false)
    // a clock set back does not keep it forever
    expect(isFresh({ createdAt }, createdAt - 1)).toBe(false)
  })
})
