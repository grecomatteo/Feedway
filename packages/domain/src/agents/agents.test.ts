import { describe, expect, test } from 'vitest'
import {
  AGENT_DAILY_POST_LIMIT_DEFAULT,
  agentClientName,
  checkAgentSettings,
  checkConsentScopes,
  DEFAULT_AGENT_MAX_SCOPE,
  agentCallLimit,
  effectiveAgentScopes,
  isKnownAgentRedirectUri,
  scopesUpTo,
  storedAgentSettings,
} from './agents.js'

describe('scopes', () => {
  test('each level adds to the one below, publishing last', () => {
    expect(scopesUpTo('read')).toEqual(['read'])
    expect(scopesUpTo('schedule')).toEqual(['read', 'drafts', 'schedule'])
    expect(scopesUpTo('publish')).toEqual(['read', 'drafts', 'schedule', 'publish'])
  })

  test('the consent keeps what the person ticked, within what was asked and allowed', () => {
    const asked = ['offline_access', 'read', 'drafts', 'schedule', 'publish']
    expect(checkConsentScopes(['read', 'drafts'], asked, 'schedule')).toEqual({
      ok: true,
      scopes: ['read', 'drafts'],
    })
    // the order of the levels, whatever the order ticked
    expect(checkConsentScopes(['schedule', 'read'], asked, 'publish')).toEqual({
      ok: true,
      scopes: ['read', 'schedule'],
    })
  })

  test('the consent refuses what reads nothing, was not asked, or the agency does not allow', () => {
    expect(checkConsentScopes(['drafts'], ['read', 'drafts'], 'publish')).toEqual({
      ok: false,
      reason: 'READ_REQUIRED',
    })
    expect(checkConsentScopes(['read', 'publish'], ['read'], 'publish')).toEqual({
      ok: false,
      reason: 'NOT_REQUESTED',
    })
    expect(checkConsentScopes(['read', 'publish'], ['read', 'publish'], 'schedule')).toEqual({
      ok: false,
      reason: 'ABOVE_MAX',
    })
    expect(checkConsentScopes(['read', 'admin'], ['read', 'admin'], 'publish')).toEqual({
      ok: false,
      reason: 'UNKNOWN',
    })
    expect(checkConsentScopes(['read', 'read'], ['read'], 'publish')).toEqual({
      ok: true,
      scopes: ['read'],
    })
  })
})

describe('settings of the agency', () => {
  test('nothing stored: on, scheduling at most, 100 posts a day', () => {
    expect(storedAgentSettings({})).toEqual({
      enabled: true,
      maxScope: DEFAULT_AGENT_MAX_SCOPE,
      dailyPostLimit: AGENT_DAILY_POST_LIMIT_DEFAULT,
    })
    expect(DEFAULT_AGENT_MAX_SCOPE).toBe('schedule')
    expect(AGENT_DAILY_POST_LIMIT_DEFAULT).toBe(100)
  })

  test('what is stored, if valid; anything else counts as the default', () => {
    expect(
      storedAgentSettings({ agents: { enabled: false, maxScope: 'publish', dailyPostLimit: 20 } }),
    ).toEqual({
      enabled: false,
      maxScope: 'publish',
      dailyPostLimit: 20,
    })
    expect(
      storedAgentSettings({ agents: { enabled: 'no', maxScope: 'admin', dailyPostLimit: -3 } }),
    ).toEqual({
      enabled: true,
      maxScope: 'schedule',
      dailyPostLimit: 100,
    })
  })

  test('the Owner chooses a level and a whole number of posts between 1 and 1000', () => {
    expect(checkAgentSettings({ enabled: true, maxScope: 'read', dailyPostLimit: 1 })).toEqual({
      ok: true,
      value: { enabled: true, maxScope: 'read', dailyPostLimit: 1 },
    })
    expect(checkAgentSettings({ enabled: 1, maxScope: 'read', dailyPostLimit: 1 })).toEqual({
      ok: false,
      field: 'enabled',
    })
    expect(checkAgentSettings({ enabled: false, maxScope: 'all', dailyPostLimit: 10 })).toEqual({
      ok: false,
      field: 'maxScope',
    })
    for (const n of [0, 1001, 2.5, Number.NaN])
      expect(checkAgentSettings({ enabled: true, maxScope: 'read', dailyPostLimit: n })).toEqual({
        ok: false,
        field: 'dailyPostLimit',
      })
  })
})

describe('clients', () => {
  test('dynamic registration only for the chats we know and a program on this computer', () => {
    for (const uri of [
      'https://claude.ai/api/mcp/auth_callback',
      'https://chatgpt.com/connector_platform_oauth_redirect',
      'http://localhost:53682/callback',
      'http://127.0.0.1:33418/cb',
      'http://[::1]:4000/cb',
    ])
      expect(isKnownAgentRedirectUri(uri), uri).toBe(true)
    for (const uri of [
      'https://evil.example/cb',
      'http://claude.ai/api/mcp/auth_callback',
      'https://claude.ai.evil.example/cb',
      'https://user:pw@claude.ai/cb',
      'https://claude.ai/cb#frag',
      'http://192.168.1.5/cb',
      'https://localhost/cb',
      'javascript:alert(1)',
      'nonvalido',
    ])
      expect(isKnownAgentRedirectUri(uri), uri).toBe(false)
  })

  test('the name shown is plain text, short, or the domain when there is none', () => {
    expect(agentClientName('Claude Code', 'https://claude.ai/cb')).toBe('Claude Code')
    expect(agentClientName('  ChatGPT  ', 'https://chatgpt.com/cb')).toBe('ChatGPT')
    expect(agentClientName(null, 'https://claude.ai/cb')).toBe('claude.ai')
    expect(agentClientName('Vai su https://evil.example', 'https://evil.example/cb')).toBe(
      'evil.example',
    )
    expect(agentClientName('x'.repeat(200), 'http://localhost:1/cb')).toHaveLength(60)
  })
})

describe('the scopes of a call', () => {
  test('only what the token, the connection and the agency all allow', () => {
    expect(
      effectiveAgentScopes(
        ['offline_access', 'read', 'drafts', 'schedule', 'publish'],
        ['read', 'drafts', 'publish'],
        'schedule',
      ),
    ).toEqual(['read', 'drafts'])
    // a scope the connection lost (reduced at a new consent) stops working at once
    expect(effectiveAgentScopes(['read', 'drafts'], ['read'], 'publish')).toEqual(['read'])
    expect(effectiveAgentScopes(['read', 'bogus'], ['read'], 'publish')).toEqual(['read'])
  })

  test('the limits of a connection: reads, writes and the rest per minute', () => {
    expect(agentCallLimit('read')).toEqual({ limit: 120, windowMs: 60_000 })
    expect(agentCallLimit('drafts')).toEqual({ limit: 30, windowMs: 60_000 })
    expect(agentCallLimit('schedule')).toEqual({ limit: 30, windowMs: 60_000 })
    expect(agentCallLimit('publish')).toEqual({ limit: 30, windowMs: 60_000 })
  })
})
