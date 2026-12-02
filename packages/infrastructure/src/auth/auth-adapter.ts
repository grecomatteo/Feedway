import { randomBytes } from 'node:crypto'
import { and, asc, desc, eq, gt, ne, or, sql } from 'drizzle-orm'
import type { Auth, Clock } from '@app/application'
import { isBeyondAbsoluteLifetime } from '@app/domain'
import {
  accounts,
  passkeys,
  sessions,
  twoFactors,
  users,
  verifications,
} from '../db/identity/schema.js'
import type { Db } from '../db/client.js'
import { uuidV7Generator } from '../system/id-generator.js'
import { toSessionInfo, type SessionRow } from './auth-method.js'
import type { BetterAuthInstance } from './better-auth.js'
import { PANEL_RESET_TOKEN_PREFIX, PASSWORD_RESET_PAGE } from './auth-hooks.js'

export interface AuthAdapterDeps {
  db: Db
  clock: Clock
}

const MAX_PASSWORD_LENGTH = 128
/** As `resetPasswordTokenExpiresIn` (better-auth.ts). */
const RESET_LINK_TTL_MS = 3600_000

/**
 * The `Auth` port over Better Auth. Session lists and revocations work on our `sessions` table
 * directly, so a revocation takes effect at once on every process (no cookie cache).
 */
export function createAuthAdapter(instance: BetterAuthInstance, deps: AuthAdapterDeps): Auth {
  const { db, clock } = deps

  async function remove(sessionId: string): Promise<void> {
    await db.delete(sessions).where(eq(sessions.id, sessionId))
  }

  return {
    async getSession(headers) {
      const { response: result, headers: answer } = await instance.api.getSession({
        headers,
        returnHeaders: true,
      })
      if (!result) return null
      // Better Auth has just read the row (no cookie cache): its fields, ours included, are
      // the row's; not read again on every request (plan 11 Task 7)
      const row = sessionRowOf(result.session)
      const now = clock.now()
      if (row.expiresAt <= now || isBeyondAbsoluteLifetime(row.createdAt, now)) {
        await remove(row.id)
        return null
      }
      return { session: toSessionInfo(row), userId: row.userId, setCookie: answer.getSetCookie() }
    },

    handler(request) {
      return instance.handler(request)
    },

    async listSessions(userId) {
      const now = clock.now()
      const rows = await db
        .select()
        .from(sessions)
        .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, now)))
        .orderBy(desc(sessions.createdAt))
      return rows.filter((row) => !isBeyondAbsoluteLifetime(row.createdAt, now)).map(toSessionInfo)
    },

    async revokeSession(userId, sessionId) {
      const removed = await db
        .delete(sessions)
        .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
        .returning({ id: sessions.id })
      return removed.length > 0
    },

    async revokeAllSessions(userId, opts) {
      const keep = opts?.exceptSessionId
      const removed = await db
        .delete(sessions)
        .where(
          and(eq(sessions.userId, userId), keep === undefined ? undefined : ne(sessions.id, keep)),
        )
        .returning({ id: sessions.id })
      return removed.length
    },

    async verifyPassword(userId, password) {
      const ctx = await instance.$context
      const credential = await ctx.internalAdapter.findCredentialAccount(userId)
      // the same bound as sign-in: an endless input never reaches the hasher
      if (!credential?.password || password.length > MAX_PASSWORD_LENGTH) return false
      return ctx.password.verify({ hash: credential.password, password })
    },

    async createUser({ id, email, name, password }) {
      const ctx = await instance.$context
      const hash = password === null ? null : await ctx.password.hash(password)
      const existing = await ctx.internalAdapter.findUserById(id)
      if (!existing) {
        // ADR 012, V2: sign-up is closed, so the account is created here with our id
        await ctx.internalAdapter.createUser(
          { id, email, name, emailVerified: true },
          { method: 'admin' },
        )
      }
      if (hash === null) return
      const credential = await ctx.internalAdapter.findCredentialAccount(id)
      if (credential) await ctx.internalAdapter.updatePassword(id, hash)
      else
        await ctx.internalAdapter.linkAccount({
          userId: id,
          providerId: 'credential',
          accountId: id,
          password: hash,
        })
    },

    async setPasswordIfNone(userId, password) {
      const ctx = await instance.$context
      const hash = await ctx.password.hash(password)
      // One transaction under the account's row lock: a recovery (`recover-user`) that marks
      // the lock and removes every way in waits for it, or it already happened and nothing is set.
      return db.transaction(async (t) => {
        const [user] = await t
          .select({ status: users.status, lockedAt: users.securityLockedAt })
          .from(users)
          .where(eq(users.id, userId))
          .for('update')
        if (!user || user.status !== 'active' || user.lockedAt !== null) return 'unavailable'
        const [credential] = await t
          .select({ id: accounts.id, password: accounts.password })
          .from(accounts)
          .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
        if (credential?.password) return 'already_set'
        if (credential)
          await t.update(accounts).set({ password: hash }).where(eq(accounts.id, credential.id))
        else
          await t.insert(accounts).values({
            id: uuidV7Generator.newId(),
            accountId: userId,
            providerId: 'credential',
            userId,
            password: hash,
          })
        return 'set'
      })
    },

    async openSession(userId, meta) {
      const opened = await instance.api.openActivationSession({
        body: { userId, ipAddress: meta.ip, userAgent: meta.userAgent },
        returnHeaders: true,
      })
      return { setCookie: opened.headers.getSetCookie(), sessionId: opened.response.sessionId }
    },

    async passwordResetUrl(email) {
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1)
      if (!user) return null
      // The token is ours, in the format `/reset-password` reads (ADR 012, V6), with a prefix the
      // library never produces (its tokens are letters and digits): the hook recognizes a link
      // copied from the panel and checks again, when it is used, that the person still works
      // for one agency only.
      const token = `${PANEL_RESET_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
      const ctx = await instance.$context
      await ctx.internalAdapter.createVerificationValue({
        identifier: `reset-password:${token}`,
        value: user.id,
        expiresAt: new Date(clock.now().getTime() + RESET_LINK_TTL_MS),
      })
      return `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(PASSWORD_RESET_PAGE)}`
    },

    async secondFactorStatus(userId) {
      const [user] = await db
        .select({ twoFactorEnabled: users.twoFactorEnabled })
        .from(users)
        .where(eq(users.id, userId))
      const rows = await db
        .select({
          id: passkeys.id,
          name: passkeys.name,
          createdAt: passkeys.createdAt,
          deviceType: passkeys.deviceType,
          backedUp: passkeys.backedUp,
        })
        .from(passkeys)
        .where(eq(passkeys.userId, userId))
        .orderBy(asc(passkeys.createdAt), asc(passkeys.id))
      return {
        totpEnabled: user?.twoFactorEnabled === true,
        passkeys: rows.map((row) => ({
          ...row,
          // the library writes only these two values
          deviceType: row.deviceType === 'multiDevice' ? 'multiDevice' : 'singleDevice',
        })),
      }
    },

    deleteAllCredentials: createCredentialEraser({ db }),
  }
}

/**
 * "Elimina il mio account": every way in goes at once. Only the database, no Better Auth: the
 * CLI (`anonymize-user`) uses it too.
 */
export function createCredentialEraser(deps: { db: Db }): Auth['deleteAllCredentials'] {
  const { db } = deps
  return async (userId) => {
    await db.transaction(async (t) => {
      const [user] = await t
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
      if (!user) return
      await t.delete(sessions).where(eq(sessions.userId, userId))
      // the password and any linked sign-in
      await t.delete(accounts).where(eq(accounts.userId, userId))
      // the authenticator secret and the recovery codes
      await t.delete(twoFactors).where(eq(twoFactors.userId, userId))
      await t.delete(passkeys).where(eq(passkeys.userId, userId))
      await t.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, userId))
      // Pending links and challenges name the person by id (reset links, the second factor
      // after the password, passkey challenges, email changes) or by address.
      await t
        .delete(verifications)
        .where(
          or(
            sql`strpos(${verifications.value}, ${userId}) > 0`,
            sql`strpos(${verifications.identifier}, ${userId}) > 0`,
            eq(verifications.identifier, user.email),
            sql`${verifications.identifier} like ${`%:${escapeLike(user.email)}`}`,
          ),
        )
    })
  }
}

/** The address as a literal inside a LIKE pattern. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`)

/** The session Better Auth read, as a `sessions` row; anything else is a bug, not a guess. */
function sessionRowOf(found: Record<string, unknown>): SessionRow {
  const date = (key: string): Date => {
    const value = found[key]
    if (!(value instanceof Date)) throw new Error(`session field ${key} is not a date`)
    return value
  }
  const text = (key: string): string | null => {
    const value = found[key]
    if (value === null || value === undefined) return null
    if (typeof value !== 'string') throw new Error(`session field ${key} is not text`)
    return value
  }
  const reauthenticatedAt = found['reauthenticatedAt']
  return {
    id: String(found['id']),
    userId: String(found['userId']),
    createdAt: date('createdAt'),
    expiresAt: date('expiresAt'),
    updatedAt: date('updatedAt'),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    authMethod: String(found['authMethod']),
    reauthenticatedAt: reauthenticatedAt == null ? null : date('reauthenticatedAt'),
  }
}
