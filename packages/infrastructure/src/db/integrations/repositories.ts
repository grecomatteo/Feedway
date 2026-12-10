import { and, eq, isNull, sql } from 'drizzle-orm'
import type { IdGenerator, IntegrationRecord, IntegrationsRepository } from '@app/application'
import { DomainError } from '@app/domain'
import type { DbExecutor } from '../client.js'
import { integrations } from './schema.js'

type Row = typeof integrations.$inferSelect

const recordOf = (row: Row): IntegrationRecord => ({
  config: row.config,
  secretEnc: row.secretEnc,
  keyVersion: row.keyVersion,
  updatedBy: row.updatedBy,
  verifiedAt: row.verifiedAt,
  rejectedAt: row.rejectedAt,
  updatedAt: row.updatedAt,
  state: row.state,
})

const BOT_ELSEWHERE = 'integrations_telegram_bot'

/** A Telegram bot already saved by another agency or the platform: said without naming which. */
async function oneBotOnePlace<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    const e = error as { code?: unknown; constraint?: unknown; cause?: typeof e }
    const pg = e.code === '23505' ? e : e.cause
    if (pg?.code === '23505' && pg.constraint === BOT_ELSEWHERE)
      throw new DomainError(
        'CONFLICT',
        'Questo bot è già usato altrove: creane uno nuovo con @BotFather',
      )
    throw error
  }
}

// a JavaScript date holds milliseconds, the column microseconds
const sameVersion = (version: Date) =>
  sql`date_trunc('milliseconds', ${integrations.updatedAt}) = ${version.toISOString()}::timestamptz`

/**
 * The platform rows, which row level security shows only in the system scope, and the agency
 * rows, which it shows only inside their agency.
 */
export function drizzleIntegrations(db: DbExecutor, ids: IdGenerator): IntegrationsRepository {
  return {
    async findPlatform(kind) {
      const [row] = await db
        .select()
        .from(integrations)
        .where(and(isNull(integrations.organizationId), eq(integrations.kind, kind)))
      return row ? recordOf(row) : null
    },
    async upsertPlatform(kind, input) {
      // new settings have not been tried yet
      const values = { ...input, verifiedAt: null, rejectedAt: null }
      const [row] = await oneBotOnePlace(
        db
          .insert(integrations)
          .values({ id: ids.newId(), organizationId: null, kind, ...values })
          .onConflictDoUpdate({
            target: [integrations.organizationId, integrations.kind],
            set: { ...values, updatedAt: sql`now()` },
          })
          .returning(),
      )
      if (!row) throw new Error('integration not stored')
      return recordOf(row)
    },
    async markPlatformVerified(kind, at, version) {
      const rows = await db
        .update(integrations)
        // the column keeps its value: a successful test is not a change of the settings
        .set({ verifiedAt: at, rejectedAt: null, updatedAt: sql`${integrations.updatedAt}` })
        .where(
          and(
            isNull(integrations.organizationId),
            eq(integrations.kind, kind),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },
    async replacePlatformSecret(kind, from, to, keyVersion) {
      const rows = await db
        .update(integrations)
        // not a change of the settings: `updated_at` is the version the panel compares
        .set({ secretEnc: to, keyVersion, updatedAt: sql`${integrations.updatedAt}` })
        .where(
          and(
            isNull(integrations.organizationId),
            eq(integrations.kind, kind),
            eq(integrations.secretEnc, from),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async deletePlatform(kind) {
      const rows = await db
        .delete(integrations)
        .where(and(isNull(integrations.organizationId), eq(integrations.kind, kind)))
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async findForOrganization(organizationId, kind) {
      const [row] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.organizationId, organizationId), eq(integrations.kind, kind)))
      return row ? recordOf(row) : null
    },

    async upsertForOrganization(organizationId, kind, saved, expected) {
      // new settings: whatever the platform refused before was about the old ones
      const input = { ...saved, rejectedAt: null }
      if (expected === null) {
        // a row written by someone else since the read wins: nothing is overwritten
        const [row] = await oneBotOnePlace(
          db
            .insert(integrations)
            .values({ id: ids.newId(), organizationId, kind, ...input })
            .onConflictDoNothing({ target: [integrations.organizationId, integrations.kind] })
            .returning(),
        )
        return row ? recordOf(row) : null
      }
      const [row] = await oneBotOnePlace(
        db
          .update(integrations)
          .set({ ...input, updatedAt: sql`now()` })
          .where(
            and(
              eq(integrations.organizationId, organizationId),
              eq(integrations.kind, kind),
              sameVersion(expected),
            ),
          )
          .returning(),
      )
      return row ? recordOf(row) : null
    },

    async deleteForOrganization(organizationId, kind, version) {
      const rows = await db
        .delete(integrations)
        .where(
          and(
            eq(integrations.organizationId, organizationId),
            eq(integrations.kind, kind),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async markVerified(organizationId, kind, at, version) {
      const rows = await db
        .update(integrations)
        .set({ verifiedAt: at, rejectedAt: null, updatedAt: sql`${integrations.updatedAt}` })
        .where(
          and(
            eq(integrations.organizationId, organizationId),
            eq(integrations.kind, kind),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async markPlatformRejected(kind, at, version) {
      const rows = await db
        .update(integrations)
        .set({ verifiedAt: null, rejectedAt: at, updatedAt: sql`${integrations.updatedAt}` })
        .where(
          and(
            isNull(integrations.organizationId),
            eq(integrations.kind, kind),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async listTelegram() {
      const rows = await db.select().from(integrations).where(eq(integrations.kind, 'telegram'))
      return rows.map((row) => ({ ...recordOf(row), organizationId: row.organizationId }))
    },

    async saveState(organizationId, kind, state, version) {
      const rows = await db
        .update(integrations)
        .set({ state, updatedAt: sql`${integrations.updatedAt}` })
        .where(
          and(
            organizationId === null
              ? isNull(integrations.organizationId)
              : eq(integrations.organizationId, organizationId),
            eq(integrations.kind, kind),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async saveTelegramBotName(organizationId, name, version) {
      const rows = await db
        .update(integrations)
        .set({
          config: sql`${integrations.config} || jsonb_build_object('botName', ${name}::text)`,
          updatedAt: sql`${integrations.updatedAt}`,
        })
        .where(
          and(
            organizationId === null
              ? isNull(integrations.organizationId)
              : eq(integrations.organizationId, organizationId),
            eq(integrations.kind, 'telegram'),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async markRejected(organizationId, kind, at, version) {
      const rows = await db
        .update(integrations)
        .set({ verifiedAt: null, rejectedAt: at, updatedAt: sql`${integrations.updatedAt}` })
        .where(
          and(
            eq(integrations.organizationId, organizationId),
            eq(integrations.kind, kind),
            sameVersion(version),
          ),
        )
        .returning({ id: integrations.id })
      return rows.length > 0
    },

    async platformState(kind) {
      const [row] = await db
        .select({ state: integrations.state })
        .from(integrations)
        .where(and(isNull(integrations.organizationId), eq(integrations.kind, kind)))
      return row ? row.state : null
    },

    async savePlatformState(kind, state) {
      // not a change of the settings: their version stays
      const rows = await db
        .update(integrations)
        .set({ state, updatedAt: sql`${integrations.updatedAt}` })
        .where(and(isNull(integrations.organizationId), eq(integrations.kind, kind)))
        .returning({ id: integrations.id })
      return rows.length > 0
    },
  }
}
