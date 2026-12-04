import { MODULES, notificationKinds, type Logger, type McpServices } from '@app/application'
import {
  createLocalDiskStorage,
  createTokenService,
  createTranslate,
  newPublicToken,
  PLATFORM_RULES,
  postgresPublishingHistory,
  systemClock,
  uuidV7Generator,
} from '@app/infrastructure'
import type { AgentHarness } from '@app/infrastructure/testing'
import it from '../../web/i18n/locales/it.json' with { type: 'json' }

/** The limits of the installation by default (ADR 021). */
export const TEST_MEDIA_LIMITS = {
  maxImageBytes: 50_000_000,
  maxVideoBytes: 300_000_000,
  workspaceMaxBytes: null,
}

/** The services of `apps/mcp` on the test database, as `main.ts` builds them. */
export function testServices(
  harness: AgentHarness,
  opts: {
    logger: Logger
    publicUrl: string
    mediaRoot: string
    queue?: McpServices['queue']
  },
): McpServices {
  return {
    uow: harness.uow,
    clock: systemClock,
    ids: uuidV7Generator,
    rateLimiter: harness.rateLimiter,
    panelUrl: new URL('https://pannello.feedway.test'),
    calendarModules: MODULES,
    defaultTimezone: 'Europe/Rome',
    logger: opts.logger,
    mediaLimits: TEST_MEDIA_LIMITS,
    newPublicToken,
    notificationKinds: notificationKinds(),
    platformRules: PLATFORM_RULES,
    publicUrl: new URL(opts.publicUrl),
    publishingHistory: postgresPublishingHistory,
    queue: opts.queue ?? { send: () => Promise.reject(new Error('no queue in this test')) },
    storage: createLocalDiskStorage({ root: opts.mediaRoot }),
    tokens: createTokenService(),
    translate: createTranslate(it),
    // no reader: a period's totals are never asked to Meta in these tests
    insights: {
      readers: {},
      connectors: {},
      tokens: {
        seal: () => Promise.reject(new Error('no tokens in these tests')),
        open: () => Promise.reject(new Error('no tokens in these tests')),
      },
    },
  }
}
