import { metaLatency } from './load.ts'
import { startMetaMock } from './index.ts'

// Development and end-to-end runs (META_MODE=mock): the fake Graph API on a fixed port. The load
// test (tools/load, plan 11 Task 6) adds its agencies and Meta's answer times, and listens where
// its containers reach it.
const port = Number(process.env.META_MOCK_PORT ?? 4010)
const host = process.env.META_MOCK_HOST ?? '127.0.0.1'
const agencies = Number(process.env.META_MOCK_LOAD_AGENCIES ?? 0)
const pagesPerAgency = Number(process.env.META_MOCK_LOAD_PAGES ?? 0)
const mock = await startMetaMock({
  port,
  host,
  ...(agencies > 0 && pagesPerAgency > 0 && { load: { agencies, pagesPerAgency } }),
  ...(process.env.META_MOCK_LATENCY === 'meta' && { latency: metaLatency }),
})
console.log(`meta-mock: ${mock.url}`)
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => void mock.stop().then(() => process.exit(0)))
