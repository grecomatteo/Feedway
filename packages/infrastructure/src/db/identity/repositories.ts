import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm'
import type {
  CredentialsRepository,
  DataExportRecord,
  DataExportStatus,
  DataExportsRepository,
  EmailChangesRepository,
  IdGenerator,
  KnownDevicesRepository,
  SessionsRepository,
  UserRecord,
  UsersRepository,
} from '@app/application'
import type { AuthMethod } from '@app/domain'
import type { DbExecutor } from '../client.js'
import type { TxContext } from '../tx-context.js'
import {
  accounts,
  dataExports,
  knownDevices,
  passkeys,
  sessions,
  twoFactors,
  users,
  verifications,
} from './schema.js'

// users and sessions have no row level security (personal data, not an agency's): every
// query names the user it is about. Only the identity module may import this file (enforced by
// dependency-cruiser from Task 7b).

const userColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  nickname: users.nickname,
  image: users.image,
  avatarKey: users.avatarKey,
  platformRole: users.platformRole,
  status: users.status,
  twoFactorEnabled: users.twoFactorEnabled,
  theme: users.theme,
  palette: users.palette,
  locale: users.locale,
  timezone: users.timezone,
  lastOrganizationId: users.lastOrganizationId,
  lastLoginAt: users.lastLoginAt,
  disabledAt: users.disabledAt,
  reactivatedAt: users.reactivatedAt,
  securityLockedAt: users.securityLockedAt,
  anonymizedAt: users.anonymizedAt,
  createdAt: users.createdAt,
}

type UserRow = Pick<typeof users.$inferSelect, keyof typeof userColumns>

// The check constraints keep the text columns inside these unions.
const toUser = (row: UserRow): UserRecord => ({
  id: row.id,
  email: row.email,
  name: row.name,
  nickname: row.nickname,
  image: row.image,
  avatarKey: row.avatarKey,
  platformRole: row.platformRole === 'admin' ? 'admin' : null,
  status: row.status as UserRecord['status'],
  twoFactorEnabled: row.twoFactorEnabled === true,
  theme: row.theme as UserRecord['theme'],
  palette: row.palette as UserRecord['palette'],
  locale: row.locale,
  timezone: row.timezone,
  lastOrganizationId: row.lastOrganizationId,
  lastLoginAt: row.lastLoginAt,
  disabledAt: row.disabledAt,
  reactivatedAt: row.reactivatedAt,
  securityLockedAt: row.securityLockedAt,
  anonymizedAt: row.anonymizedAt,
  createdAt: row.createdAt,
})

function systemOnly(ctx: TxContext, what: string): void {
  if (ctx.kind !== 'system') throw new Error(`${what} only in the system scope`)
}

// Personal tables have no row level security: outside the system scope a user reaches only their
// own rows, whatever id the caller passes.
function ownUser(ctx: TxContext, userId: string): string {
  if (ctx.kind !== 'system' && ctx.userId !== userId) {
    throw new Error('personal data of another user is reachable only in the system scope')
  }
  return userId
}

export function drizzleUsers(db: DbExecutor, ctx: TxContext): UsersRepository {
  return {
    async findById(id) {
      const [row] = await db.select(userColumns).from(users).where(eq(users.id, id))
      return row ? toUser(row) : null
    },
    async summaries(ids) {
      if (ids.length === 0) return []
      const list = [...ids]
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          nickname: users.nickname,
          avatarKey: users.avatarKey,
          status: users.status,
          disabledAt: users.disabledAt,
          anonymizedAt: users.anonymizedAt,
          lastLoginAt: users.lastLoginAt,
          twoFactorEnabled: users.twoFactorEnabled,
        })
        .from(users)
        .where(inArray(users.id, list))
      // only how many: never a key or a credential id
      const counts = await db
        .select({ userId: passkeys.userId, n: count() })
        .from(passkeys)
        .where(inArray(passkeys.userId, list))
        .groupBy(passkeys.userId)
      const passkeysOf = new Map(counts.map((c) => [c.userId, c.n]))
      return rows.map((row) => ({
        ...row,
        status: row.status as UserRecord['status'],
        twoFactorEnabled: row.twoFactorEnabled === true,
        passkeys: passkeysOf.get(row.id) ?? 0,
      }))
    },
    async findByEmail(email) {
      const [row] = await db.select(userColumns).from(users).where(eq(users.email, email))
      return row ? toUser(row) : null
    },
    async findByIdForUpdate(id) {
      const [row] = await db.select(userColumns).from(users).where(eq(users.id, id)).for('update')
      return row ? toUser(row) : null
    },
    async sharesOrganization(a, b) {
      const { rows } = await db.execute<{ shares: boolean }>(
        sql`select shares_active_organization(${a}, ${b}) as shares`,
      )
      return rows[0]?.shares === true
    },
    async setLastLoginAt(id, at) {
      await db.update(users).set({ lastLoginAt: at }).where(eq(users.id, id))
    },
    async disable(id, at) {
      const changed = await db
        .update(users)
        .set({ status: 'disabled', disabledAt: at })
        .where(and(eq(users.id, id), eq(users.status, 'active')))
        .returning({ id: users.id })
      return changed.length > 0
    },
    async enable(id, at) {
      if (ctx.kind !== 'system') throw new Error('accounts are enabled only in the system scope')
      const changed = await db
        .update(users)
        .set({ status: 'active', disabledAt: null, reactivatedAt: at })
        .where(and(eq(users.id, id), eq(users.status, 'disabled'), isNull(users.anonymizedAt)))
        .returning({ id: users.id })
      return changed.length > 0
    },
    async markSecurityLocked(id, at) {
      const marked = await db
        .update(users)
        .set({ securityLockedAt: at })
        // a new lock while a recovery is pending (reactivated after the last lock) counts again
        .where(
          and(
            eq(users.id, ownUser(ctx, id)),
            or(
              isNull(users.securityLockedAt),
              sql`${users.reactivatedAt} >= ${users.securityLockedAt}`,
            ),
          ),
        )
        .returning({ id: users.id })
      return marked.length > 0
    },
    async platformAdminExists() {
      const [row] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.platformRole, 'admin'))
        .limit(1)
      return row !== undefined
    },
    async clearSecurityLock(id) {
      if (ctx.kind !== 'system')
        throw new Error('a security lock is cleared only in the system scope')
      await db.update(users).set({ securityLockedAt: null }).where(eq(users.id, id))
    },
    async listActiveMembersWithZones() {
      systemOnly(ctx, 'listActiveMembersWithZones')
      const { rows } = await db.execute<{
        user_id: string
        timezone: string | null
        agency_time_zones: (string | null)[]
      }>(sql`
        select u.id as user_id, u.timezone,
               array_agg(o.settings->>'timezone' order by m.created_at, o.id) as agency_time_zones
          from users u
          join organization_members m on m.user_id = u.id and m.status = 'active'
          join organizations o on o.id = m.organization_id and o.status = 'active'
         where u.status = 'active' and u.anonymized_at is null
         group by u.id, u.timezone
         order by u.id`)
      return rows.map((r) => ({
        userId: r.user_id,
        timeZone: r.timezone,
        agencyTimeZones: r.agency_time_zones,
      }))
    },
    async listActivePlatformAdmins() {
      if (ctx.kind !== 'system')
        throw new Error('platform administrators are listed only in the system scope')
      const rows = await db
        .select(userColumns)
        .from(users)
        .where(
          and(
            eq(users.platformRole, 'admin'),
            eq(users.status, 'active'),
            isNull(users.anonymizedAt),
          ),
        )
      return rows.map(toUser)
    },
    async setPlatformAdmin(id) {
      if (ctx.kind !== 'system') throw new Error('platform roles change only in the system scope')
      await db.update(users).set({ platformRole: 'admin' }).where(eq(users.id, id))
    },
    async setNickname(id, nickname) {
      await db
        .update(users)
        .set({ nickname })
        .where(eq(users.id, ownUser(ctx, id)))
    },
    async updateProfile(id, fields) {
      const set: Partial<typeof users.$inferInsert> = {}
      if (fields.name !== undefined) set.name = fields.name
      if (fields.nickname !== undefined) set.nickname = fields.nickname
      if (fields.theme !== undefined) set.theme = fields.theme
      if (fields.palette !== undefined) set.palette = fields.palette
      if (fields.timezone !== undefined) set.timezone = fields.timezone
      if (Object.keys(set).length === 0) return
      await db
        .update(users)
        .set(set)
        .where(eq(users.id, ownUser(ctx, id)))
    },
    async setAvatar(id, avatar) {
      await db
        .update(users)
        .set({ avatarKey: avatar?.key ?? null, image: avatar?.image ?? null })
        .where(eq(users.id, ownUser(ctx, id)))
    },
    async storedAvatarKeysOf(ids) {
      if (ctx.kind !== 'system')
        throw new Error('the stored photos are read only in the system scope')
      if (ids.length === 0) return []
      const rows = await db
        .select({ key: users.avatarKey })
        .from(users)
        .where(inArray(users.id, [...ids]))
      return rows.flatMap((r) => (r.key === null ? [] : [r.key]))
    },

    async avatarKeyOf(id) {
      const [row] = await db
        .select({ avatarKey: users.avatarKey })
        .from(users)
        // a disabled or anonymized account shows no photo, whatever its memberships say
        .where(and(eq(users.id, id), eq(users.status, 'active'), isNull(users.anonymizedAt)))
      return row?.avatarKey ?? null
    },
    async changeEmail(id, email) {
      const own = ownUser(ctx, id)
      // only whether the address is taken, never whose it is
      const [other] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, own)))
        .limit(1)
      if (other) return 'taken'
      try {
        // in a savepoint: two confirmations of the same address at once, the unique index decides
        await db.transaction((sp) =>
          sp.update(users).set({ email, emailVerified: true }).where(eq(users.id, own)),
        )
      } catch (error) {
        const code = (error as { code?: unknown; cause?: { code?: unknown } }).cause?.code
        if (code === '23505' || (error as { code?: unknown }).code === '23505') return 'taken'
        throw error
      }
      return 'changed'
    },
    async setLastOrganization(id, organizationId) {
      await db
        .update(users)
        .set({ lastOrganizationId: organizationId })
        .where(eq(users.id, ownUser(ctx, id)))
    },
    async signInFactors(id) {
      const own = ownUser(ctx, id)
      // one statement: the session reads these on every request (plan 11 Task 7)
      const { rows } = await db.execute<{ passkeys: number; has_password: boolean }>(
        sql`select (select count(*)::int from ${passkeys} where ${passkeys.userId} = ${own}) as passkeys,
                   exists (select 1 from ${accounts}
                           where ${accounts.userId} = ${own} and ${accounts.providerId} = 'credential'
                             and ${accounts.password} is not null) as has_password`,
      )
      const row = rows[0]
      return { passkeys: row?.passkeys ?? 0, hasPassword: row?.has_password === true }
    },
    async countPasskeys(id) {
      const [row] = await db
        .select({ n: count() })
        .from(passkeys)
        .where(eq(passkeys.userId, ownUser(ctx, id)))
      return row?.n ?? 0
    },
    async anonymize(id, change) {
      await db
        .update(users)
        .set({
          name: change.name,
          email: change.email,
          emailVerified: false,
          nickname: null,
          image: null,
          avatarKey: null,
          timezone: null,
          lastOrganizationId: null,
          status: 'disabled',
          disabledAt: sql`coalesce(${users.disabledAt}, ${change.at})`,
          anonymizedAt: sql`coalesce(${users.anonymizedAt}, ${change.at})`,
        })
        .where(eq(users.id, ownUser(ctx, id)))
    },
    async listDisabledBefore(before) {
      systemOnly(ctx, 'disabled accounts are listed')
      const rows = await db
        .select(userColumns)
        .from(users)
        .where(
          and(
            eq(users.status, 'disabled'),
            isNull(users.anonymizedAt),
            lt(users.disabledAt, before),
          ),
        )
        .orderBy(users.disabledAt, users.id)
      return rows.map(toUser)
    },
  }
}

export function drizzleSessions(db: DbExecutor, ctx: TxContext): SessionsRepository {
  const ofUser = (userId: string, sessionId: string) =>
    and(eq(sessions.id, sessionId), eq(sessions.userId, ownUser(ctx, userId)))
  return {
    async findForUser(userId) {
      ownUser(ctx, userId)
      const rows = await db
        .select({
          id: sessions.id,
          userId: sessions.userId,
          createdAt: sessions.createdAt,
          updatedAt: sessions.updatedAt,
          expiresAt: sessions.expiresAt,
          ipAddress: sessions.ipAddress,
          userAgent: sessions.userAgent,
          authMethod: sessions.authMethod,
          reauthenticatedAt: sessions.reauthenticatedAt,
        })
        .from(sessions)
        .where(eq(sessions.userId, userId))
        .orderBy(sessions.createdAt)
      return rows.map((row) => ({ ...row, authMethod: row.authMethod as AuthMethod }))
    },
    async setReauthenticated(userId, sessionId, at) {
      const updated = await db
        .update(sessions)
        .set({ reauthenticatedAt: at })
        .where(ofUser(userId, sessionId))
        .returning({ id: sessions.id })
      return updated.length > 0
    },
    async setAuthMethod(userId, sessionId, method) {
      await db.update(sessions).set({ authMethod: method }).where(ofUser(userId, sessionId))
    },
    async delete(userId, sessionId) {
      const deleted = await db
        .delete(sessions)
        .where(ofUser(userId, sessionId))
        .returning({ id: sessions.id })
      return deleted.length > 0
    },
    async deleteAllForUser(userId) {
      const deleted = await db
        .delete(sessions)
        .where(eq(sessions.userId, ownUser(ctx, userId)))
        .returning({ id: sessions.id })
      return deleted.length
    },
    async deleteExpiredBefore(before) {
      systemOnly(ctx, 'expired sessions are deleted')
      const deleted = await db
        .delete(sessions)
        .where(lt(sessions.expiresAt, before))
        .returning({ id: sessions.id })
      return deleted.length
    },
  }
}

// Same rule as sessions: known devices are personal and reachable only for the scope's user.
export function drizzleKnownDevices(db: DbExecutor, ctx: TxContext): KnownDevicesRepository {
  return {
    async count(userId) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(knownDevices)
        .where(eq(knownDevices.userId, ownUser(ctx, userId)))
      return row?.n ?? 0
    },
    async touch(userId, deviceHash, at, olderHashes = []) {
      const owner = ownUser(ctx, userId)
      if (olderHashes.length > 0) {
        // the device seen under an older key version takes the new hash, unless that row exists
        const [old] = await db
          .select({ hash: knownDevices.deviceHash })
          .from(knownDevices)
          .where(
            and(eq(knownDevices.userId, owner), inArray(knownDevices.deviceHash, [...olderHashes])),
          )
          .limit(1)
        if (old)
          await db
            .update(knownDevices)
            .set({ deviceHash, lastSeenAt: at })
            .where(
              and(
                eq(knownDevices.userId, owner),
                eq(knownDevices.deviceHash, old.hash),
                sql`not exists (select 1 from ${knownDevices} k where k.user_id = ${owner} and k.device_hash = ${deviceHash})`,
              ),
            )
      }
      // xmax = 0 only on a freshly inserted row: tells an insert from an update in one statement
      const [row] = await db
        .insert(knownDevices)
        .values({ userId: owner, deviceHash, firstSeenAt: at, lastSeenAt: at })
        .onConflictDoUpdate({
          target: [knownDevices.userId, knownDevices.deviceHash],
          set: { lastSeenAt: at },
        })
        .returning({ inserted: sql<boolean>`(xmax = 0)` })
      return row?.inserted === true
    },
    async deleteAllForUser(userId) {
      const deleted = await db
        .delete(knownDevices)
        .where(eq(knownDevices.userId, ownUser(ctx, userId)))
        .returning({ userId: knownDevices.userId })
      return deleted.length
    },
    async list(userId) {
      return db
        .select({ firstSeenAt: knownDevices.firstSeenAt, lastSeenAt: knownDevices.lastSeenAt })
        .from(knownDevices)
        .where(eq(knownDevices.userId, ownUser(ctx, userId)))
        .orderBy(desc(knownDevices.lastSeenAt))
    },
    async deleteUnusedBefore(before) {
      systemOnly(ctx, 'unused devices are deleted')
      const deleted = await db
        .delete(knownDevices)
        .where(lt(knownDevices.lastSeenAt, before))
        .returning({ userId: knownDevices.userId })
      return deleted.length
    },
  }
}

const dataExportColumns = {
  id: dataExports.id,
  userId: dataExports.userId,
  status: dataExports.status,
  storageKey: dataExports.storageKey,
  expiresAt: dataExports.expiresAt,
  createdAt: dataExports.createdAt,
  updatedAt: dataExports.updatedAt,
}

const toDataExport = (row: {
  id: string
  userId: string
  status: string
  storageKey: string | null
  expiresAt: Date | null
  createdAt: Date
  updatedAt: Date
}): DataExportRecord => ({ ...row, status: row.status as DataExportStatus })

export function drizzleDataExports(db: DbExecutor, ctx: TxContext): DataExportsRepository {
  return {
    async create(entry) {
      await db.insert(dataExports).values({
        id: entry.id,
        userId: ownUser(ctx, entry.userId),
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
      })
    },
    async findActive(userId, staleBefore) {
      const [row] = await db
        .select(dataExportColumns)
        .from(dataExports)
        .where(
          and(
            eq(dataExports.userId, ownUser(ctx, userId)),
            inArray(dataExports.status, ['pending', 'running']),
            gte(dataExports.updatedAt, staleBefore),
          ),
        )
        .orderBy(desc(dataExports.createdAt), desc(dataExports.id))
        .limit(1)
      return row ? toDataExport(row) : null
    },
    async countSince(userId, since) {
      const [row] = await db
        .select({ n: count() })
        .from(dataExports)
        .where(and(eq(dataExports.userId, ownUser(ctx, userId)), gte(dataExports.createdAt, since)))
      return row?.n ?? 0
    },
    async find(userId, id) {
      const [row] = await db
        .select(dataExportColumns)
        .from(dataExports)
        .where(and(eq(dataExports.userId, ownUser(ctx, userId)), eq(dataExports.id, id)))
      return row ? toDataExport(row) : null
    },
    async listRecent(userId, limit) {
      const rows = await db
        .select(dataExportColumns)
        .from(dataExports)
        .where(eq(dataExports.userId, ownUser(ctx, userId)))
        .orderBy(desc(dataExports.createdAt), desc(dataExports.id))
        .limit(limit)
      return rows.map(toDataExport)
    },
    async claim(userId, id, staleBefore, at) {
      const claimed = await db
        .update(dataExports)
        .set({ status: 'running', updatedAt: at })
        .where(
          and(
            eq(dataExports.userId, ownUser(ctx, userId)),
            eq(dataExports.id, id),
            or(
              eq(dataExports.status, 'pending'),
              and(eq(dataExports.status, 'running'), lt(dataExports.updatedAt, staleBefore)),
            ),
          ),
        )
        .returning({ id: dataExports.id })
      return claimed.length > 0
    },
    async update(userId, id, change) {
      const updated = await db
        .update(dataExports)
        .set({
          status: change.status,
          ...(change.storageKey !== undefined && { storageKey: change.storageKey }),
          ...(change.expiresAt !== undefined && { expiresAt: change.expiresAt }),
          updatedAt: change.at,
        })
        .where(and(eq(dataExports.userId, ownUser(ctx, userId)), eq(dataExports.id, id)))
        .returning({ id: dataExports.id })
      return updated.length > 0
    },
    async listExpiredReady(now) {
      systemOnly(ctx, 'expired exports are listed')
      const rows = await db
        .select(dataExportColumns)
        .from(dataExports)
        .where(and(eq(dataExports.status, 'ready'), lt(dataExports.expiresAt, now)))
      return rows.map(toDataExport)
    },
    async failStuck(before, at) {
      systemOnly(ctx, 'stuck exports are failed')
      const failed = await db
        .update(dataExports)
        .set({ status: 'failed', updatedAt: at })
        .where(
          and(
            inArray(dataExports.status, ['pending', 'running']),
            lt(dataExports.updatedAt, before),
          ),
        )
        .returning({ id: dataExports.id })
      return failed.length
    },
    async deleteAllForUser(userId) {
      const deleted = await db
        .delete(dataExports)
        .where(eq(dataExports.userId, ownUser(ctx, userId)))
        .returning({ id: dataExports.id })
      return deleted.length
    },
  }
}

/**
 * Prefix of reset tokens issued by the platform. Like every token of ours it is never letters
 * and digits only; unlike the agencies' `panel.` links it is not limited to people of one
 * agency (auth-hooks.ts checks only `panel.`).
 */
export const PLATFORM_RESET_TOKEN_PREFIX = 'platform.'

export function drizzleCredentials(
  db: DbExecutor,
  ids: IdGenerator,
  ctx: TxContext,
): CredentialsRepository {
  const onlySystem = () => {
    if (ctx.kind !== 'system') throw new Error('credentials change only in the system scope')
  }
  return {
    async listPasskeys(userId) {
      return db
        .select({
          name: passkeys.name,
          deviceType: passkeys.deviceType,
          backedUp: passkeys.backedUp,
          createdAt: passkeys.createdAt,
        })
        .from(passkeys)
        .where(eq(passkeys.userId, ownUser(ctx, userId)))
        .orderBy(passkeys.createdAt)
    },
    async removePassword(userId) {
      onlySystem()
      const removed = await db
        .delete(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
        .returning({ id: accounts.id })
      return removed.length > 0
    },
    async hasPassword(userId) {
      const [row] = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.providerId, 'credential'),
            isNotNull(accounts.password),
          ),
        )
        .limit(1)
      return row !== undefined
    },
    async issueAccountRecovery(userId, expiresAt) {
      onlySystem()
      const token = `${PLATFORM_RESET_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
      // the row Better Auth's internalAdapter.createVerificationValue would write (no hashing
      // of the identifier is configured): the contract is proved by the platform tests
      await db.insert(verifications).values({
        id: ids.newId(),
        identifier: `reset-password:${token}`,
        value: userId,
        expiresAt,
      })
      return token
    },
    async removeSecondFactors(userId) {
      onlySystem()
      const removedPasskeys = await db
        .delete(passkeys)
        .where(eq(passkeys.userId, userId))
        .returning({ id: passkeys.id })
      // the row holds the authenticator secret and the recovery codes
      const removedTotp = await db
        .delete(twoFactors)
        .where(eq(twoFactors.userId, userId))
        .returning({ id: twoFactors.id })
      await db.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, userId))
      return { passkeys: removedPasskeys.length, totp: removedTotp.length }
    },
    async revokePendingTokens(userId) {
      // Better Auth names the person in `value`: the id alone (reset links, the second factor
      // after the password) or inside JSON (passkey challenges). A uuid never appears by chance.
      const deleted = await db
        .delete(verifications)
        .where(sql`strpos(${verifications.value}, ${ownUser(ctx, userId)}) > 0`)
        .returning({ id: verifications.id })
      return deleted.length
    },
    async deleteExpiredVerifications(now) {
      onlySystem()
      const deleted = await db
        .delete(verifications)
        .where(lt(verifications.expiresAt, now))
        .returning({ id: verifications.id })
      return deleted.length
    },
  }
}

/** Stored like Better Auth's own pending links, so "Non sono stato io" revokes it with them. */
const emailChangeIdentifier = (userId: string) => `email-change:${userId}`

interface StoredEmailChange {
  userId: string
  to: string
  tokenHash: string
}

function parseEmailChange(value: string): StoredEmailChange | null {
  try {
    const parsed = JSON.parse(value) as Partial<StoredEmailChange>
    return typeof parsed.userId === 'string' &&
      typeof parsed.to === 'string' &&
      typeof parsed.tokenHash === 'string'
      ? { userId: parsed.userId, to: parsed.to, tokenHash: parsed.tokenHash }
      : null
  } catch {
    return null
  }
}

export function drizzleEmailChanges(
  db: DbExecutor,
  ids: IdGenerator,
  ctx: TxContext,
): EmailChangesRepository {
  async function current(userId: string, now: Date, lock = false) {
    const query = db
      .select({ value: verifications.value, expiresAt: verifications.expiresAt })
      .from(verifications)
      .where(
        and(
          eq(verifications.identifier, emailChangeIdentifier(ownUser(ctx, userId))),
          gt(verifications.expiresAt, now),
        ),
      )
      .limit(1)
    // a confirmation holds the row until it commits: a newer request waits, then replaces it
    const [row] = lock ? await query.for('update') : await query
    if (!row) return null
    const stored = parseEmailChange(row.value)
    return stored?.userId === userId ? { stored, expiresAt: row.expiresAt } : null
  }
  return {
    async replace(userId, change) {
      const identifier = emailChangeIdentifier(ownUser(ctx, userId))
      await db.delete(verifications).where(eq(verifications.identifier, identifier))
      const value: StoredEmailChange = {
        userId,
        to: change.to,
        tokenHash: change.tokenHash.toString('base64url'),
      }
      await db.insert(verifications).values({
        id: ids.newId(),
        identifier,
        value: JSON.stringify(value),
        expiresAt: change.expiresAt,
      })
    },
    async findByToken(userId, tokenHash, now) {
      const found = await current(userId, now, true)
      if (!found) return null
      const stored = Buffer.from(found.stored.tokenHash, 'base64url')
      if (stored.length !== tokenHash.length || !timingSafeEqual(stored, tokenHash)) return null
      return { userId, to: found.stored.to, expiresAt: found.expiresAt }
    },
    async findForUser(userId, now) {
      const found = await current(userId, now)
      return found ? { userId, to: found.stored.to, expiresAt: found.expiresAt } : null
    },
    async deleteForUser(userId) {
      await db
        .delete(verifications)
        .where(eq(verifications.identifier, emailChangeIdentifier(ownUser(ctx, userId))))
    },
  }
}
