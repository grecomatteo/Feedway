import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createLinkPieces, parseUploadId } from '../server/public-host/upload/pieces.ts'

// The files of an upload link sent in pieces (ADR 029): one sender at a time per link, and the
// disk budget held before the link is asked, so first pieces arriving together cannot pass it.

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pieces-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const body = (text: string) => Readable.from([Buffer.from(text)])
const yes = () => Promise.resolve(null)
const A = 'aaaaaaaa-1111'
const B = 'bbbbbbbb-2222'

test('a second sender on the same link neither resets nor joins the file arriving', async () => {
  const pieces = createLinkPieces(join(dir, 'p'))
  expect(await pieces.receive('tok', A, { start: 0, end: 2, total: 6 }, body('abc'), yes)).toEqual({
    kind: 'partial',
    received: 3,
  })
  expect(await pieces.receive('tok', B, { start: 0, end: 2, total: 6 }, body('xyz'), yes)).toEqual({
    kind: 'in_use',
  })
  expect(await pieces.receive('tok', B, { start: 3, end: 5, total: 6 }, body('xyz'), yes)).toEqual({
    kind: 'in_use',
  })
  const last = await pieces.receive('tok', A, { start: 3, end: 5, total: 6 }, body('def'), yes)
  expect(last.kind).toBe('complete')
  if (last.kind !== 'complete') return
  expect(await readFile(last.path, 'utf8')).toBe('abcdef')
  await last.done()
  // the link is free again
  expect(
    (await pieces.receive('tok', B, { start: 0, end: 2, total: 6 }, body('xyz'), yes)).kind,
  ).toBe('partial')
})

test('the same sender may start its file again from the first piece', async () => {
  const pieces = createLinkPieces(join(dir, 'p'))
  await pieces.receive('tok', A, { start: 0, end: 2, total: 6 }, body('abc'), yes)
  expect(await pieces.receive('tok', A, { start: 0, end: 2, total: 6 }, body('abc'), yes)).toEqual({
    kind: 'partial',
    received: 3,
  })
})

test('first pieces arriving together cannot pass the disk budget while the links answer', async () => {
  const pieces = createLinkPieces(join(dir, 'p'), { maxBytes: 10 })
  let answer: () => void = () => undefined
  const slow = () =>
    new Promise<string | null>((resolve) => {
      answer = () => {
        resolve(null)
      }
    })
  const first = pieces.receive('one', A, { start: 0, end: 2, total: 8 }, body('abc'), slow)
  await new Promise((r) => setTimeout(r, 10))
  expect(await pieces.receive('two', B, { start: 0, end: 2, total: 8 }, body('abc'), yes)).toEqual({
    kind: 'busy',
  })
  answer()
  expect((await first).kind).toBe('partial')
})

test('a refused link gives its share of the budget back', async () => {
  const pieces = createLinkPieces(join(dir, 'p'), { maxBytes: 10 })
  expect(
    await pieces.receive('one', A, { start: 0, end: 2, total: 8 }, body('abc'), () =>
      Promise.resolve('gone'),
    ),
  ).toEqual({ kind: 'refused', reason: 'gone' })
  expect(
    (await pieces.receive('two', B, { start: 0, end: 2, total: 8 }, body('abc'), yes)).kind,
  ).toBe('partial')
})

test('the sender id is taken only when it looks like one', () => {
  expect(parseUploadId('0b7c2f9e-4d1a-4f7e-9a51-2c3d4e5f6a7b')).toBe(
    '0b7c2f9e-4d1a-4f7e-9a51-2c3d4e5f6a7b',
  )
  expect(parseUploadId('short')).toBe('')
  expect(parseUploadId('x'.repeat(65))).toBe('')
  expect(parseUploadId('a b c d e f g h')).toBe('')
  expect(parseUploadId(['aaaaaaaa', 'bbbbbbbb'])).toBe('')
  expect(parseUploadId(undefined)).toBe('')
})
