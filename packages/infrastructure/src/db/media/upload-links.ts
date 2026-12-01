import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import type { UploadLinkFailure, UploadLinkRecord, UploadLinksRepository } from '@app/application'
import type { UploadLinkKind } from '@app/domain'
import type { DbExecutor } from '../client.js'
import { uploadLinks } from './schema.js'

// The links that bring files from an agent (plan 10 Task M5): every query but the token's
// lookup filters by the agency in SQL too; row level security is the second barrier. The
// token's hash never leaves this file.

const columns = {
  id: uploadLinks.id,
  organizationId: uploadLinks.organizationId,
  workspaceId: uploadLinks.workspaceId,
  folderId: uploadLinks.folderId,
  createdBy: uploadLinks.createdBy,
  connectionId: uploadLinks.connectionId,
  clientName: uploadLinks.clientName,
  kind: uploadLinks.kind,
  maxFiles: uploadLinks.maxFiles,
  declared: uploadLinks.declared,
  mediaIds: uploadLinks.mediaIds,
  failures: uploadLinks.failures,
  expiresAt: uploadLinks.expiresAt,
  usedAt: uploadLinks.usedAt,
  createdAt: uploadLinks.createdAt,
}

type Row = Omit<UploadLinkRecord, 'kind' | 'failures'> & { kind: string; failures: unknown }

const toRecord = (r: Row): UploadLinkRecord => ({
  ...r,
  kind: r.kind as UploadLinkKind,
  failures: Array.isArray(r.failures) ? (r.failures as UploadLinkFailure[]) : [],
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** At most this many refusals kept per link: a page that keeps failing does not grow the row. */
const FAILURES_KEPT = 50

export function drizzleUploadLinks(db: DbExecutor): UploadLinksRepository {
  const mine = (organizationId: string, id: string) =>
    and(eq(uploadLinks.organizationId, organizationId), eq(uploadLinks.id, id))
  return {
    async create(link) {
      const [row] = await db
        .insert(uploadLinks)
        .values({
          id: link.id,
          organizationId: link.organizationId,
          workspaceId: link.workspaceId,
          folderId: link.folderId,
          createdBy: link.createdBy,
          connectionId: link.connectionId,
          clientName: link.clientName,
          kind: link.kind,
          tokenHash: link.tokenHash,
          maxFiles: link.maxFiles,
          declared: link.declared ?? null,
          expiresAt: link.expiresAt,
        })
        .returning(columns)
      if (!row) throw new Error('upload link not created')
      return toRecord(row)
    },
    async purgeExpired(organizationId, before, limit) {
      const rows = await db
        .delete(uploadLinks)
        .where(
          inArray(
            uploadLinks.id,
            db
              .select({ id: uploadLinks.id })
              .from(uploadLinks)
              .where(
                and(
                  eq(uploadLinks.organizationId, organizationId),
                  lt(uploadLinks.expiresAt, before),
                ),
              )
              .limit(limit),
          ),
        )
        .returning({ id: uploadLinks.id })
      return rows.length
    },

    async find(organizationId, id, opts = {}) {
      if (!UUID.test(id)) return null
      const query = db.select(columns).from(uploadLinks).where(mine(organizationId, id))
      const [row] = await (opts.forUpdate ? query.for('update') : query)
      return row ? toRecord(row) : null
    },
    async findByTokenHash(tokenHash) {
      const [row] = await db
        .select({
          id: uploadLinks.id,
          organizationId: uploadLinks.organizationId,
          workspaceId: uploadLinks.workspaceId,
        })
        .from(uploadLinks)
        .where(eq(uploadLinks.tokenHash, tokenHash))
      return row ?? null
    },
    async claim(organizationId, id, at) {
      const rows = await db
        .update(uploadLinks)
        .set({ usedAt: at, updatedAt: sql`now()` })
        .where(and(mine(organizationId, id), isNull(uploadLinks.usedAt)))
        .returning({ id: uploadLinks.id })
      return rows.length === 1
    },
    async recordArrival(organizationId, id, mediaId, opts) {
      await db
        .update(uploadLinks)
        .set({
          mediaIds: sql`array_append(${uploadLinks.mediaIds}, ${mediaId}::uuid)`,
          ...(opts.used && { usedAt: sql`now()` }),
          updatedAt: sql`now()`,
        })
        .where(mine(organizationId, id))
    },
    async recordFailure(organizationId, id, failure, opts) {
      await db
        .update(uploadLinks)
        .set({
          failures: sql`case when jsonb_array_length(${uploadLinks.failures}) < ${FAILURES_KEPT}
                        then ${uploadLinks.failures} || ${JSON.stringify([failure])}::jsonb
                        else ${uploadLinks.failures} end`,
          ...(opts.used && { usedAt: opts.at }),
          updatedAt: sql`now()`,
        })
        .where(mine(organizationId, id))
    },
  }
}
