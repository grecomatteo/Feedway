import { and, count, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm'
import type { ShareLinkRecord, ShareLinksRepository, ShareLinkScope } from '@app/application'
import { readShareLinkOptions } from '@app/domain'
import type { DbExecutor } from '../client.js'
import { shareLinks } from './schema.js'

// The client's links (plan 10 Task 4): every query but the token's lookup filters by the agency
// and the client in SQL too; row level security is the second barrier. The token's hash never
// leaves this file.

const columns = {
  id: shareLinks.id,
  organizationId: shareLinks.organizationId,
  workspaceId: shareLinks.workspaceId,
  label: shareLinks.label,
  createdBy: shareLinks.createdBy,
  options: shareLinks.options,
  passwordHash: shareLinks.passwordHash,
  passwordVersion: shareLinks.passwordVersion,
  expiresAt: shareLinks.expiresAt,
  revokedAt: shareLinks.revokedAt,
  lastViewedAt: shareLinks.lastViewedAt,
  viewCount: shareLinks.viewCount,
  createdAt: shareLinks.createdAt,
  updatedAt: shareLinks.updatedAt,
}

type Row = Omit<ShareLinkRecord, 'options'> & { options: unknown }
const toRecord = (r: Row): ShareLinkRecord => ({ ...r, options: readShareLinkOptions(r.options) })

const inScope = (scope: ShareLinkScope) =>
  and(
    eq(shareLinks.organizationId, scope.organizationId),
    eq(shareLinks.workspaceId, scope.workspaceId),
  )

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A minute between two counted openings (plan 10 Task 4). */
const VIEW_EVERY = "interval '1 minute'"

export function drizzleShareLinks(db: DbExecutor): ShareLinksRepository {
  async function findOne(scope: ShareLinkScope, id: string, forUpdate: boolean) {
    if (!UUID.test(id)) return null
    const query = db
      .select(columns)
      .from(shareLinks)
      .where(and(inScope(scope), eq(shareLinks.id, id)))
    const [row] = await (forUpdate ? query.for('update') : query)
    return row ? toRecord(row) : null
  }
  return {
    async list(scope) {
      const rows = await db
        .select(columns)
        .from(shareLinks)
        .where(inScope(scope))
        .orderBy(desc(shareLinks.createdAt), desc(shareLinks.id))
      return rows.map(toRecord)
    },
    async countActive(scope, now) {
      const [row] = await db
        .select({ n: count() })
        .from(shareLinks)
        .where(
          and(
            inScope(scope),
            isNull(shareLinks.revokedAt),
            or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)),
          ),
        )
      return row?.n ?? 0
    },
    find: (scope, id) => findOne(scope, id, false),
    findForUpdate: (scope, id) => findOne(scope, id, true),
    async create(link) {
      await db.insert(shareLinks).values({
        id: link.id,
        organizationId: link.organizationId,
        workspaceId: link.workspaceId,
        tokenHash: link.tokenHash,
        label: link.label,
        createdBy: link.createdBy,
        options: link.options,
        passwordHash: link.passwordHash,
        expiresAt: link.expiresAt,
      })
      const created = await findOne(
        { organizationId: link.organizationId, workspaceId: link.workspaceId },
        link.id,
        false,
      )
      if (!created) throw new Error('share link not written')
      return created
    },
    async update(scope, id, change) {
      if (!UUID.test(id)) return false
      const rows = await db
        .update(shareLinks)
        // the fields of a change one by one; `updated_at` moves with `$onUpdate`
        .set({
          ...(change.label === undefined ? {} : { label: change.label }),
          ...(change.options === undefined ? {} : { options: change.options }),
          ...(change.expiresAt === undefined ? {} : { expiresAt: change.expiresAt }),
          ...(change.passwordHash === undefined
            ? {}
            : {
                passwordHash: change.passwordHash,
                passwordVersion: sql`${shareLinks.passwordVersion} + 1`,
              }),
        })
        .where(and(inScope(scope), eq(shareLinks.id, id)))
        .returning({ id: shareLinks.id })
      return rows.length > 0
    },
    async revoke(scope, id, at) {
      if (!UUID.test(id)) return false
      const rows = await db
        .update(shareLinks)
        .set({ revokedAt: at })
        .where(and(inScope(scope), eq(shareLinks.id, id), isNull(shareLinks.revokedAt)))
        .returning({ id: shareLinks.id })
      return rows.length > 0
    },
    async findByTokenHash(tokenHash) {
      const [row] = await db
        .select({
          id: shareLinks.id,
          organizationId: shareLinks.organizationId,
          workspaceId: shareLinks.workspaceId,
          expiresAt: shareLinks.expiresAt,
          revokedAt: shareLinks.revokedAt,
        })
        .from(shareLinks)
        .where(eq(shareLinks.tokenHash, tokenHash))
      return row ?? null
    },
    async purgeEnded(organizationId, before, limit) {
      const rows = await db
        .delete(shareLinks)
        .where(
          inArray(
            shareLinks.id,
            db
              .select({ id: shareLinks.id })
              .from(shareLinks)
              .where(
                and(
                  eq(shareLinks.organizationId, organizationId),
                  or(lt(shareLinks.revokedAt, before), lt(shareLinks.expiresAt, before)),
                ),
              )
              .limit(limit),
          ),
        )
        .returning({ id: shareLinks.id })
      return rows.length
    },

    async recordView(organizationId, id, now) {
      if (!UUID.test(id)) return false
      const rows = await db
        .update(shareLinks)
        // a count, not a change of the link: `updated_at` stays where the agency left it
        .set({
          viewCount: sql`${shareLinks.viewCount} + 1`,
          lastViewedAt: now,
          updatedAt: sql`${shareLinks.updatedAt}`,
        })
        .where(
          and(
            eq(shareLinks.organizationId, organizationId),
            eq(shareLinks.id, id),
            or(
              isNull(shareLinks.lastViewedAt),
              lte(shareLinks.lastViewedAt, sql`${now}::timestamptz - ${sql.raw(VIEW_EVERY)}`),
            ),
          ),
        )
        .returning({ id: shareLinks.id })
      return rows.length > 0
    },
  }
}
