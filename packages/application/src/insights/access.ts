import { hasInsightsPermissions } from '@app/domain/platforms/meta'
import { isModuleEnabled, storedTimeZone, type Platform, type UsageReading } from '@app/domain'
import type { AvatarProcessor } from '../ports/avatar-processor.js'
import type { Clock } from '../ports/clock.js'
import type { ConnectionTokens } from '../ports/connection-tokens.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { InsightsReaders, InsightsSession } from '../ports/insights-reader.js'
import type { JobQueue } from '../ports/job-queue.js'
import type { Logger } from '../ports/logger.js'
import type {
  ConnectionCredentials,
  PlatformConnector,
  PlatformConnectors,
  PlatformLoad,
} from '../ports/platform-connector.js'
import type { Storage } from '../ports/storage.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// What every job of the statistics needs to read an account: the agency active with the module
// on, the account active, its connection's token and the agency's app. The token is opened in
// the job's transaction and used outside it; it never leaves the worker.

export interface InsightsJobDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  logger: Logger
  queue: Pick<JobQueue, 'send'>
  readers: InsightsReaders
  connectors: PlatformConnectors
  tokens: ConnectionTokens
  storage: Storage
  /** sharp: the posts' thumbnails, as the accounts' pictures (WebP, no metadata). */
  images: AvatarProcessor
}

/** The account as the statistics read it. */
export interface InsightsTarget {
  organizationId: string
  accountId: string
  platform: Platform
  externalId: string
  /** The agency's zone: its days are the statistics' days. */
  timeZone: string
  connector: PlatformConnector
  credentials: ConnectionCredentials
  /** The account's last reading of Meta's usage and the agency's latest (§8.6). */
  usage: { account: UsageReading | null; agency: UsageReading | null }
  open: (signal?: AbortSignal) => InsightsSession
}

/** Why an account is not read: none of these is an error of the job. */
export type InsightsSkip =
  /** the agency is suspended, the module is off, or the account is gone or inactive */
  | 'skipped'
  /** the connection does not work now, or the agency has no app */
  | 'unreachable'
  /** no reader for the connection's kind */
  | 'no_reader'
  /** the connection was granted without the statistics permission (plan 12b, S-P2) */
  | 'permission_missing'

/** Whether the agency collects statistics: active and the module on (S-P5). */
export async function collectsInsights(tx: Tx, organizationId: string): Promise<boolean> {
  const organization = await tx.organizations.findById(organizationId)
  return organization?.status === 'active' && isModuleEnabled(organization.settings, 'insights')
}

/** The account and what reads it, inside the job's transaction. */
export async function openInsightsTarget(
  tx: Tx,
  deps: Pick<InsightsJobDeps, 'readers' | 'connectors' | 'tokens'>,
  organizationId: string,
  accountId: string,
): Promise<InsightsTarget | InsightsSkip> {
  const organization = await tx.organizations.findById(organizationId)
  if (organization?.status !== 'active') return 'skipped'
  if (!isModuleEnabled(organization.settings, 'insights')) return 'skipped'
  const account = await tx.accounts.findById(organizationId, accountId)
  if (account?.active !== true) return 'skipped'
  const connection = await tx.connections.findWithToken(organizationId, account.connectionId)
  if (!connection || connection.status !== 'active') return 'unreachable'
  const reader = deps.readers[connection.kind]
  const connector = deps.connectors[connection.kind]
  if (!reader || !connector) return 'no_reader'
  // a connection saved before the permissions were kept (null) is tried: Meta answers for it
  if (connection.scopes !== null && !hasInsightsPermissions(connection.scopes, account.platform))
    return 'permission_missing'
  const app = await connector.loadAppCredentials(tx, organizationId)
  if (app === null) return 'unreachable'
  const token = await deps.tokens.open(tx, {
    organizationId,
    id: connection.id,
    tokenEnc: connection.tokenEnc,
  })
  const credentials: ConnectionCredentials = { app, token }
  const usage = await tx.accounts.usageReadings(organizationId, accountId)
  const target = { platform: account.platform, externalId: account.externalId }
  return {
    organizationId,
    accountId,
    ...target,
    timeZone: storedTimeZone(organization.settings),
    connector,
    credentials,
    usage,
    open: (signal) => reader.open(credentials, target, signal ? { signal } : {}),
  }
}

/** The platform's counters of the last answer, kept on the account as the publishing keeps them. */
export async function recordInsightsLoad(
  tx: Tx,
  organizationId: string,
  accountId: string,
  load: PlatformLoad | null,
  at: Date,
): Promise<void> {
  if (!load || (load.accountPercent === null && load.appPercent === null)) return
  await tx.accounts.recordUsageReading(organizationId, accountId, { ...load, readAt: at })
}
