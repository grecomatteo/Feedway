import { expect, test } from 'vitest'
import {
  META_INSIGHTS_PERMISSIONS,
  META_REQUIRED_PERMISSIONS,
  hasInsightsPermissions,
} from './permissions.js'

test('the statistics permissions are never required: publishing works without them', () => {
  for (const p of META_INSIGHTS_PERMISSIONS)
    expect(META_REQUIRED_PERMISSIONS).not.toContain(p as never)
})

test('each platform needs its own statistics permission', () => {
  const ig = ['instagram_basic', 'instagram_manage_insights']
  expect(hasInsightsPermissions(ig, 'instagram')).toBe(true)
  expect(hasInsightsPermissions(ig, 'facebook')).toBe(false)
  expect(hasInsightsPermissions(ig)).toBe(false)
  expect(hasInsightsPermissions(['read_insights'], 'facebook')).toBe(true)
  expect(hasInsightsPermissions([...META_INSIGHTS_PERMISSIONS])).toBe(true)
})

test('scopes never read count as without the permission', () => {
  expect(hasInsightsPermissions(null, 'instagram')).toBe(false)
  expect(hasInsightsPermissions(null)).toBe(false)
})
