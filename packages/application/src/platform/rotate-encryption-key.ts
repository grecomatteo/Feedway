import type { IntegrationStore, PlatformIntegrationKind } from '../ports/integration-store.js'
import type { KeyRing } from '../ports/key-ring.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import type { SYSTEM_PLATFORM_ACTOR } from './platform-actor.js'

export interface EncryptionKeyRotationReport {
  /** The version everything is sealed with now. */
  version: number
  /** Agencies' data keys sealed again. */
  organizationKeys: number
  /** Platform secrets (SMTP, Telegram, monitoring) sealed again. */
  platformSecrets: number
  /** Agencies whose data key no listed version opens: left as they were. */
  unreadableOrganizations: string[]
  unreadablePlatformSecrets: PlatformIntegrationKind[]
}

/**
 * `cli rotate-encryption-key` (D-35): after a new version is added to APP_ENCRYPTION_KEYS,
 * seals again with it every value an older version sealed, the agencies' data keys and the
 * platform's secrets. The agencies' own secrets (Meta tokens, App Secrets, Telegram bots) are
 * sealed with their data key, which does not change, so they stay as they are and readable.
 *
 * One transaction per agency, then one for the platform: an interruption leaves the rest under
 * the old version, still readable, and running it again finishes the job. Only the system (the
 * command line) runs it.
 */
export async function rotateEncryptionKey(
  deps: { uow: UnitOfWork; keyRing: KeyRing; integrations: IntegrationStore },
  _caller: typeof SYSTEM_PLATFORM_ACTOR,
  onOrganization?: (done: number, total: number) => void,
): Promise<EncryptionKeyRotationReport> {
  const report: EncryptionKeyRotationReport = {
    version: deps.keyRing.platformVersion(),
    organizationKeys: 0,
    platformSecrets: 0,
    unreadableOrganizations: [],
    unreadablePlatformSecrets: [],
  }
  const ids = await deps.uow.runAsSystem('platform: list organizations to reseal', async (tx) =>
    (await tx.organizations.listAll()).map((o) => o.id),
  )
  for (const [index, organizationId] of ids.entries()) {
    const { resealed, unreadable } = await deps.uow.runAsSystem(
      'platform: reseal an organization key',
      (tx) => deps.keyRing.resealOrganizationKeys(tx, organizationId),
    )
    report.organizationKeys += resealed
    // a key no version opens: the others go on, the command says which agency
    if (unreadable > 0) report.unreadableOrganizations.push(organizationId)
    onOrganization?.(index + 1, ids.length)
  }
  const platform = await deps.uow.runAsSystem('platform: reseal platform secrets', (tx) =>
    deps.integrations.resealPlatform(tx),
  )
  report.platformSecrets = platform.resealed
  report.unreadablePlatformSecrets = platform.unreadable
  await deps.uow.runAsSystem('platform: record the key rotation', (tx) =>
    tx.audit.record({
      organizationId: null,
      actorId: null,
      source: 'system',
      action: 'platform.encryption_key_rotated',
      entity: 'platform',
      entityId: null,
      workspaceId: null,
      ip: null,
      data: {
        version: report.version,
        organizationKeys: report.organizationKeys,
        platformSecrets: report.platformSecrets,
        unreadable: report.unreadableOrganizations.length + report.unreadablePlatformSecrets.length,
      },
    }),
  )
  return report
}

const PLATFORM_KINDS: Readonly<Record<PlatformIntegrationKind, true>> = {
  smtp: true,
  telegram: true,
  heartbeat: true,
}

export interface EncryptionKeyCheck {
  /** Agencies whose data key none of the configured versions opens. */
  unreadableOrganizations: string[]
  unreadablePlatformSecrets: PlatformIntegrationKind[]
}

/**
 * At the worker's start (D-35): every agency's data key and every platform secret opens with
 * the configured versions of APP_ENCRYPTION_KEY. A version missing from APP_ENCRYPTION_KEYS, or
 * a key that is not the one that sealed (a file rewritten by hand), shows here, at the update,
 * instead of at the first token a publication needs.
 */
/**
 * A value the keys do not open counts as unreadable; a failed query (a table of another version,
 * a database down) is not about the keys and is thrown: `restore.sh` must not send the person
 * to change keys that are right (review of PR #440).
 */
function notOpened(error: unknown): false {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) throw error
  }
  return false
}

export async function checkEncryptionKeys(deps: {
  uow: UnitOfWork
  keyRing: KeyRing
  integrations: IntegrationStore
}): Promise<EncryptionKeyCheck> {
  const check: EncryptionKeyCheck = { unreadableOrganizations: [], unreadablePlatformSecrets: [] }
  const ids = await deps.uow.runAsSystem('platform: list organizations to check', async (tx) =>
    (await tx.organizations.listAll()).map((o) => o.id),
  )
  for (const organizationId of ids) {
    const opened = await deps.uow
      .runAsSystem('platform: open an organization key', async (tx) => {
        // an agency without a data key has nothing sealed to open
        if ((await tx.organizationKeys.list(organizationId)).length > 0)
          await deps.keyRing.forOrganization(tx, organizationId)
      })
      .then(() => true, notOpened)
    if (!opened) check.unreadableOrganizations.push(organizationId)
  }
  for (const kind of Object.keys(PLATFORM_KINDS) as PlatformIntegrationKind[]) {
    const opened = await deps.uow
      .runAsSystem('platform: open a platform secret', (tx) =>
        deps.integrations.platformCredentials(tx, kind),
      )
      .then(() => true, notOpened)
    if (!opened) check.unreadablePlatformSecrets.push(kind)
  }
  return check
}
