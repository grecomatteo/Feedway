import { DEFAULT_SHARE_LINK_OPTIONS } from '@app/domain'
import { describe, expect, test } from 'vitest'
import type { ClientPlanEntry } from '../plan/index.js'
import type { ClientPostRecord } from '../posts/index.js'
import { toClientViewPlanItem, toClientViewPost } from './view.js'

// The fields of the client's view (plan 10, «Campi dichiarati»): a key not listed here fails the
// test, so a field added to a record of the panel never reaches the client by itself.

const now = new Date('2026-12-10T12:00:00Z')

const post = (over: Partial<ClientPostRecord> = {}): ClientPostRecord =>
  ({
    id: 'p1',
    type: 'reel',
    status: 'published',
    scheduledAt: new Date('2026-12-09T17:00:00Z'),
    localDate: '2026-12-09',
    localTime: '18:00',
    caption: 'Il pane di domani',
    platforms: ['instagram'],
    accounts: [{ platform: 'instagram', name: '@forno.luce' }],
    files: [
      { mediaId: 'm1', kind: 'video', thumbnail: true, preview: true },
      { mediaId: 'm2', kind: 'image', thumbnail: false, preview: false },
    ],
    cover: null,
    permalinks: [{ platform: 'instagram', url: 'https://www.instagram.com/reel/abc/' }],
    // what a wider record would carry: none of it may come out
    note: 'Nota interna',
    createdBy: 'u1',
    labelIds: ['l1'],
    lastErrorMessage: 'Token scaduto',
    ...over,
  }) as ClientPostRecord

describe('a post in the client’s view', () => {
  test('has the declared keys only', () => {
    const shown = toClientViewPost(post(), DEFAULT_SHARE_LINK_OPTIONS, now)
    expect(Object.keys(shown ?? {}).sort()).toEqual([
      'accounts',
      'caption',
      'cover',
      'files',
      'id',
      'links',
      'localDate',
      'localTime',
      'platforms',
      'state',
      'type',
    ])
    expect(Object.keys(shown?.files[0] ?? {}).sort()).toEqual(['kind', 'mediaId', 'playable'])
    expect(Object.keys(shown?.links[0] ?? {}).sort()).toEqual(['platform', 'url'])
    expect(shown?.accounts).toEqual([{ platform: 'instagram', name: '@forno.luce' }])
  })

  test('shows only the files with a thumbnail; a video plays with its preview copy', () => {
    expect(toClientViewPost(post(), DEFAULT_SHARE_LINK_OPTIONS, now)?.files).toEqual([
      { mediaId: 'm1', kind: 'video', playable: true },
    ])
  })

  test('follows the options: no text, no previews, no published posts', () => {
    const off = { ...DEFAULT_SHARE_LINK_OPTIONS, caption: false, previews: false }
    expect(toClientViewPost(post({ status: 'scheduled' }), off, now)).toMatchObject({
      caption: null,
      files: [],
    })
    const noPublished = { ...DEFAULT_SHARE_LINK_OPTIONS, published: false }
    expect(toClientViewPost(post(), noPublished, now)).toBeNull()
    // a post on its way stays, without links
    expect(toClientViewPost(post({ status: 'partial' }), noPublished, now)).toMatchObject({
      state: 'going_out',
      links: [],
    })
  })

  test('a reel shows the photo chosen as its cover, only with the previews and a thumbnail', () => {
    const cover = { mediaId: 'c1', kind: 'image' as const, thumbnail: true, preview: false }
    expect(toClientViewPost(post({ cover }), DEFAULT_SHARE_LINK_OPTIONS, now)?.cover).toBe('c1')
    const noPreviews = { ...DEFAULT_SHARE_LINK_OPTIONS, previews: false }
    expect(toClientViewPost(post({ cover }), noPreviews, now)?.cover).toBeNull()
    const notReady = { ...cover, thumbnail: false }
    expect(
      toClientViewPost(post({ cover: notReady }), DEFAULT_SHARE_LINK_OPTIONS, now)?.cover,
    ).toBeNull()
    expect(toClientViewPost(post(), DEFAULT_SHARE_LINK_OPTIONS, now)?.cover).toBeNull()
  })

  test('a draft, a paused or a cancelled post is not shown', () => {
    for (const status of ['draft', 'paused', 'cancelled'] as const)
      expect(toClientViewPost(post({ status }), DEFAULT_SHARE_LINK_OPTIONS, now), status).toBeNull()
  })
})

test('a content of the plan has the declared keys only: never the note', () => {
  const entry = {
    id: 'i1',
    type: 'carousel',
    title: 'Menu di Natale',
    localDate: '2026-12-20',
    localTime: null,
    note: 'Usa la luce del mattino',
    postId: 'p9',
  } as ClientPlanEntry
  expect(Object.keys(toClientViewPlanItem(entry)).sort()).toEqual([
    'id',
    'localDate',
    'localTime',
    'title',
    'type',
  ])
})
