import { describe, expect, test } from 'vitest'
import { MAINTENANCE_KEEP, maintenanceCutoffs, orphanCandidate, pictureFiles } from './cleanup.js'

const ORG = '0b9e3f4a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
const ID = '6f1e2d3c-4b5a-4968-8776-655443322110'
const at = (iso: string) => new Date(iso)

describe('maintenanceCutoffs', () => {
  test('each limit is the time kept before now', () => {
    const c = maintenanceCutoffs(at('2026-12-02T03:15:00Z'))
    expect(c.notificationsReadBefore).toEqual(at('2026-09-03T03:15:00Z'))
    expect(c.notificationsAllBefore).toEqual(at('2026-06-05T03:15:00Z'))
    expect(c.deliveriesBefore).toEqual(at('2026-11-02T03:15:00Z'))
    expect(c.outboxBefore).toEqual(at('2026-11-02T03:15:00Z'))
    expect(c.outboxKeyedBefore).toEqual(at('2025-12-02T03:15:00Z'))
    expect(c.shareLinksBefore).toEqual(at('2025-12-02T03:15:00Z'))
    expect(c.bulkImportRowsBefore).toEqual(at('2026-11-02T03:15:00Z'))
    expect(c.uploadLinksBefore).toEqual(at('2026-11-25T03:15:00Z'))
    expect(c.auditBefore).toEqual(at('2026-11-01T03:15:00Z'))
    expect(c.orphanFilesBefore).toEqual(at('2026-12-01T03:15:00Z'))
  })

  test('every kept time has its limit', () => {
    expect(Object.keys(maintenanceCutoffs(new Date()))).toHaveLength(
      Object.keys(MAINTENANCE_KEEP).length,
    )
  })

  test('the activity log keeps at least a whole month', () => {
    expect(MAINTENANCE_KEEP.auditMs).toBeGreaterThanOrEqual(31 * 86_400_000)
  })
})

describe('orphanCandidate', () => {
  test('the five folders of the closed list', () => {
    expect(orphanCandidate(`org/${ORG}/insights/${ID}/${ID}.webp`)).toEqual({
      kind: 'insights_thumbnail',
      organizationId: ORG,
      accountId: ID,
    })
    expect(orphanCandidate(`org/${ORG}/media/${ID}/original.jpg`)).toEqual({
      kind: 'media',
      organizationId: ORG,
      mediaId: ID,
    })
    expect(orphanCandidate(`org/${ORG}/accounts/${ID}/avatar/abc.webp`)).toEqual({
      kind: 'account_avatar',
      organizationId: ORG,
      accountId: ID,
    })
    expect(orphanCandidate(`org/${ORG}/logo/abc.png`)).toEqual({
      kind: 'logo',
      organizationId: ORG,
    })
    expect(orphanCandidate(`users/${ID}/avatar/abc-64.webp`)).toEqual({
      kind: 'user_avatar',
      userId: ID,
    })
  })

  test.each([
    `org/${ORG}/logo/staging/abc.webp`,
    `users/${ID}/avatar/staging/abc.webp`,
    `users/${ID}/exports/abc.zip`,
    `org/${ORG}/workspaces/${ID}/logo/abc.webp`,
    `org/${ORG}/media/${ID}/sub/original.jpg`,
    `org/${ORG}/media/not-an-id/original.jpg`,
    `org/${ORG}/uploads/${ID}`,
    `org/${ORG}/insights/${ID}/sub/abc.webp`,
    `org/${ORG}/insights/not-an-id/abc.webp`,
    'elsewhere/file',
  ])('%s is not in the list', (key) => {
    expect(orphanCandidate(key)).toBeNull()
  })
})

test('the files of a picture', () => {
  expect(pictureFiles('org/x/logo/h')).toEqual([
    'org/x/logo/h.webp',
    'org/x/logo/h-64.webp',
    'org/x/logo/h.png',
  ])
})
