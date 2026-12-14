import { describe, expect, test } from 'vitest'
import { isPanelEditable, type PostStatus, type TargetStatus } from '../app/utils/post-state.ts'

type Editable = Parameters<typeof isPanelEditable>[0]
const post = (
  over: { status?: PostStatus; scheduledAt?: string | null; destinations?: TargetStatus[] } = {},
) =>
  ({
    status: over.status ?? 'publishing',
    scheduledAt: over.scheduledAt === undefined ? '2020-01-01T10:00:00Z' : over.scheduledAt,
    destinations: (over.destinations ?? ['preparing']).map((status) => ({ status })),
  }) as unknown as Editable

describe('isPanelEditable', () => {
  test('after «Pubblica subito», while it is being prepared: «Modifica» (test of 0.20.0, E.3.2)', () => {
    expect(isPanelEditable(post())).toBe(true)
    expect(isPanelEditable(post({ status: 'scheduled', destinations: ['scheduled'] }))).toBe(true)
  })

  test('before its time, as before', () => {
    expect(isPanelEditable(post({ scheduledAt: '2099-12-16T10:00:00Z' }))).toBe(true)
  })

  test('never once a destination is being published or out, nor for a draft', () => {
    expect(isPanelEditable(post({ destinations: ['publishing'] }))).toBe(false)
    expect(isPanelEditable(post({ destinations: ['ready', 'published'] }))).toBe(false)
    expect(isPanelEditable(post({ status: 'draft' }))).toBe(false)
    expect(isPanelEditable(post({ scheduledAt: null }))).toBe(false)
  })
})
