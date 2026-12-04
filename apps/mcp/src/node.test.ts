import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { mcpListener } from './node.js'
import type { McpApp } from './server.js'

// ADR 029: the address the MCP server counts its limits by, on each of its two ports

const silent = { debug() {}, info() {}, warn() {}, error() {}, child: () => silent }
let server: Server | null = null

afterEach(async () => {
  const s = server
  server = null
  if (s) await new Promise((resolve) => s.close(resolve))
})

async function start(address: 'forwarded' | 'cloudflare') {
  const app = {
    fetch: (_request: Request, ip: string | null) => Promise.resolve(Response.json({ ip })),
  } as unknown as McpApp
  const s = createServer(
    mcpListener(app, { logger: silent as never, origin: 'https://pub.esempio.it', address }),
  )
  server = s
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${String((s.address() as AddressInfo).port)}/mcp`
}

const forged = { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }

test('on the Funnel port the address is the last X-Forwarded-For entry', async () => {
  const r = await fetch(await start('forwarded'), { headers: forged })
  expect(await r.json()).toEqual({ ip: '203.0.113.9' })
})

test('on the tunnel port the address is CF-Connecting-IP', async () => {
  const r = await fetch(await start('cloudflare'), { headers: forged })
  expect(await r.json()).toEqual({ ip: '198.51.100.7' })
})

test('on the tunnel port, without CF-Connecting-IP, the tunnel itself counts', async () => {
  const r = await fetch(await start('cloudflare'), { headers: { 'x-forwarded-for': '6.6.6.6' } })
  expect(await r.json()).toEqual({ ip: '127.0.0.1' })
})
