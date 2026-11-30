import type { ShareLinkDto } from '@app/contracts'
import { describe, expect, it } from 'vitest'
import {
  checkShareForm,
  formOfLink,
  newShareForm,
  shareLinkSummary,
  shareRequest,
  shareActions,
  shareViews,
} from '../app/utils/share-links.ts'

const t = (key: string, named: Record<string, unknown> = {}) =>
  Object.keys(named).length === 0 ? key : `${key}${JSON.stringify(named)}`

const link = (over: Partial<ShareLinkDto> = {}): ShareLinkDto => ({
  id: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  label: 'Per Marco',
  options: { caption: true, previews: true, published: true, plan: true, nextDays: null },
  locked: false,
  expiresOn: null,
  expiresAt: null,
  revokedAt: null,
  state: 'active',
  viewCount: 0,
  lastViewedAt: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  ...over,
})

const TODAY = '2026-11-30'
const NOW = new Date('2026-11-30T15:00:00.000Z')

describe('newShareForm', () => {
  it('starts with the defaults of the plan (Scelta 3): everything on but the days, no password, no end', () => {
    const form = newShareForm()
    expect(form).toMatchObject({
      label: '',
      caption: true,
      previews: true,
      published: true,
      plan: true,
      limitDays: false,
      nextDays: 30,
      password: 'none',
      secret: '',
      expires: false,
      expiresOn: '',
    })
  })
})

describe('checkShareForm', () => {
  it('asks for a name from 1 to 60 characters', () => {
    expect(checkShareForm({ ...newShareForm(), label: '   ' }, TODAY)).toEqual({
      field: 'label',
      key: 'share.form.errors.label',
    })
    expect(checkShareForm({ ...newShareForm(), label: 'x'.repeat(61) }, TODAY)?.field).toBe('label')
    expect(checkShareForm({ ...newShareForm(), label: 'Per Marco' }, TODAY)).toBeNull()
  })

  it('asks for a password of at least 8 characters only when one is being set', () => {
    const base = { ...newShareForm(), label: 'Per Marco' }
    expect(checkShareForm({ ...base, password: 'set', secret: 'corta' }, TODAY)).toEqual({
      field: 'password',
      key: 'share.form.errors.password',
    })
    expect(checkShareForm({ ...base, password: 'set', secret: 'abbastanza' }, TODAY)).toBeNull()
    expect(checkShareForm({ ...base, password: 'keep', secret: '' }, TODAY)).toBeNull()
    expect(checkShareForm({ ...base, password: 'none', secret: 'x' }, TODAY)).toBeNull()
  })

  it('refuses an end in the past and asks for a day when the link expires', () => {
    const base = { ...newShareForm(), label: 'Per Marco', expires: true }
    expect(checkShareForm({ ...base, expiresOn: '2026-11-29' }, TODAY)).toEqual({
      field: 'expiresOn',
      key: 'share.form.errors.past',
    })
    expect(checkShareForm({ ...base, expiresOn: '' }, TODAY)).toEqual({
      field: 'expiresOn',
      key: 'share.form.errors.day',
    })
    // today is still allowed: the link closes at the end of the day
    expect(checkShareForm({ ...base, expiresOn: TODAY }, TODAY)).toBeNull()
    // a day left in the field does not count when the switch is off
    expect(checkShareForm({ ...base, expires: false, expiresOn: '2020-01-01' }, TODAY)).toBeNull()
  })
})

describe('shareRequest', () => {
  it('sends everything for a new link', () => {
    const form = {
      ...newShareForm(),
      label: '  Per Marco ',
      plan: false,
      limitDays: true,
      nextDays: 60 as const,
      password: 'set' as const,
      secret: 'una password',
      expires: true,
      expiresOn: '2026-12-31',
    }
    expect(shareRequest(form)).toEqual({
      label: 'Per Marco',
      options: { caption: true, previews: true, published: true, plan: false, nextDays: 60 },
      password: 'una password',
      expiresOn: '2026-12-31',
    })
  })

  it('sends no password and no end when they are off', () => {
    expect(shareRequest({ ...newShareForm(), label: 'Stampa' })).toEqual({
      label: 'Stampa',
      options: { caption: true, previews: true, published: true, plan: true, nextDays: null },
      password: null,
      expiresOn: null,
    })
  })

  it('sends only what changed for a link that is there', () => {
    const before = link({ locked: true, expiresOn: '2026-12-31' })
    const form = formOfLink(before)
    expect(shareRequest(form, before)).toEqual({})
    expect(shareRequest({ ...form, label: 'Per Anna' }, before)).toEqual({ label: 'Per Anna' })
    expect(shareRequest({ ...form, previews: false }, before)).toEqual({
      options: { caption: true, previews: false, published: true, plan: true, nextDays: null },
    })
    expect(shareRequest({ ...form, password: 'none' }, before)).toEqual({ password: null })
    expect(shareRequest({ ...form, password: 'set', secret: 'nuova password' }, before)).toEqual({
      password: 'nuova password',
    })
    expect(shareRequest({ ...form, expires: false }, before)).toEqual({ expiresOn: null })
  })
})

describe('formOfLink', () => {
  it('keeps the password of a locked link and reads the days', () => {
    const form = formOfLink(
      link({
        locked: true,
        options: { caption: false, previews: true, published: true, plan: true, nextDays: 90 },
        expiresOn: '2027-01-15',
      }),
    )
    expect(form).toMatchObject({
      label: 'Per Marco',
      caption: false,
      limitDays: true,
      nextDays: 90,
      password: 'keep',
      expires: true,
      expiresOn: '2027-01-15',
    })
    expect(formOfLink(link()).password).toBe('none')
  })
})

describe('shareLinkSummary', () => {
  it('says what the client sees, in short, and the password and the end', () => {
    expect(shareLinkSummary(link(), { plan: true, now: NOW }, t)).toEqual([
      'share.summary.caption',
      'share.summary.previews',
      'share.summary.published',
      'share.summary.plan',
    ])
    const narrow = link({
      options: { caption: false, previews: false, published: false, plan: true, nextDays: 30 },
      locked: true,
      expiresOn: '2026-12-31',
    })
    expect(shareLinkSummary(narrow, { plan: false, now: NOW }, t)).toEqual([
      'share.summary.onlyScheduled',
      'share.summary.nextDays{"n":30}',
      'share.summary.locked',
      'share.summary.expires{"day":"31 dicembre"}',
    ])
  })

  it('says when a link stopped instead of when it ends', () => {
    expect(
      shareLinkSummary(
        link({ state: 'revoked', revokedAt: '2026-11-29T17:04:00.000Z' }),
        { plan: true, now: NOW },
        t,
      ).at(-1),
    ).toBe('share.summary.revoked{"day":"29 novembre"}')
    expect(
      shareLinkSummary(
        link({ state: 'expired', expiresOn: '2026-11-20' }),
        { plan: true, now: NOW },
        t,
      ).at(-1),
    ).toBe('share.summary.expired{"day":"20 novembre"}')
  })
})

describe('shareViews', () => {
  const now = new Date('2026-11-30T15:00:00.000Z')
  it('says when the client opened it, in the agency’s zone', () => {
    expect(shareViews(link(), { now, timeZone: 'Europe/Rome' }, t)).toBe('share.views.never')
    expect(
      shareViews(
        link({ viewCount: 3, lastViewedAt: '2026-11-29T17:04:00.000Z' }),
        { now, timeZone: 'Europe/Rome' },
        t,
      ),
    ).toBe('share.views.many{"n":3,"when":"ieri alle 18:04"}')
    expect(
      shareViews(
        link({ viewCount: 1, lastViewedAt: '2026-11-30T09:30:00.000Z' }),
        { now, timeZone: 'Europe/Rome' },
        t,
      ),
    ).toBe('share.views.once{"when":"oggi alle 10:30"}')
  })
})

describe('shareActions', () => {
  const ready = { archived: false, active: 3, publicUrlConfigured: true }
  it('offers a new link and changes while the client is active and below 20 links', () => {
    expect(shareActions(ready)).toEqual({ create: true, edit: true, why: null })
  })
  it('only revokes on an archived client', () => {
    expect(shareActions({ ...ready, archived: true })).toEqual({
      create: false,
      edit: false,
      why: 'archived',
    })
  })
  it('stops new links at 20 active ones, but still changes them', () => {
    expect(shareActions({ ...ready, active: 20 })).toEqual({
      create: false,
      edit: true,
      why: 'full',
    })
  })
  it('offers no new link without the public address, and says it elsewhere', () => {
    expect(shareActions({ ...ready, publicUrlConfigured: false })).toEqual({
      create: false,
      edit: true,
      why: null,
    })
  })
})
