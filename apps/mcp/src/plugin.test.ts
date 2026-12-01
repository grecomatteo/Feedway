import { readFileSync } from 'node:fs'
import { MODULES, mcpToolsOf } from '@app/application'
import { describe, expect, test } from 'vitest'

// The plugin of Claude Code (plan 10 Task M10): the marketplace of the repository points at it,
// it asks for the address of the server once and its skill names only tools that exist.

const root = new URL('../../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const json = (path: string) => JSON.parse(read(path)) as Record<string, unknown>

describe('the plugin of Claude Code', () => {
  test('the marketplace lists it where it is', () => {
    const marketplace = json('.claude-plugin/marketplace.json') as {
      plugins: { name: string; source: string }[]
    }
    expect(marketplace.plugins).toEqual([
      expect.objectContaining({ name: 'feedway', source: './integrations/claude-code' }),
    ])
  })

  test('has the version of Feedway, which release-please keeps up to date', () => {
    const plugin = json('integrations/claude-code/.claude-plugin/plugin.json')
    const release = json('.release-please-manifest.json')
    expect(plugin['version']).toBe(release['.'])
    const config = read('release-please-config.json')
    expect(config).toContain('integrations/claude-code/.claude-plugin/plugin.json')
  })

  test('the server is the address the person gives, with no secret in the files', () => {
    const plugin = json('integrations/claude-code/.claude-plugin/plugin.json') as {
      userConfig: Record<string, { required?: boolean; sensitive?: boolean }>
    }
    expect(plugin.userConfig['mcp_url']?.required).toBe(true)
    expect(json('integrations/claude-code/.mcp.json')).toEqual({
      mcpServers: { feedway: { type: 'http', url: '${user_config.mcp_url}' } },
    })
  })

  test('the skill names only tools of Feedway', () => {
    const skill = read('integrations/claude-code/skills/feedway/SKILL.md')
    const tools = new Set(mcpToolsOf(MODULES).map((t) => t.name))
    const named = [...skill.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1] ?? '')
    expect(named.length).toBeGreaterThan(10)
    expect(named.filter((n) => !tools.has(n) && n !== 'mcp_url')).toEqual([])
  })
})
