import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type {
  IdGenerator,
  PostRecord,
  PostRepository,
  PostScope,
  PostTargetRecord,
} from '@app/application'
import {
  CANCELLED_IN_PANEL_KEY,
  DISCARD_KEY,
  compareUses,
  postStatusFromTargets,
  type MediaUse,
} from '@app/domain'
import type {
  Platform,
  PostCover,
  PostOptions,
  PostStatus,
  PostType,
  PublishingPostStatus,
  TargetStatus,
} from '@app/domain'
import type { DbExecutor } from '../client.js'
import { postLabels, postMedia, postNotes, posts, postTargets } from './schema.js'

/** Ids that are not UUIDs never reach the database (a column of type uuid refuses them). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Every query filters by agency and workspace in SQL as well: row level security is the second
// barrier.

const postColumns = {
  id: posts.id,
  organizationId: posts.organizationId,
  workspaceId: posts.workspaceId,
  type: posts.type,
  caption: posts.caption,
  captionByPlatform: posts.captionByPlatform,
  scheduledAt: posts.scheduledAt,
  timezone: posts.timezone,
  status: posts.status,
  options: posts.options,
  instagramCollaborators: posts.instagramCollaborators,
  createdBy: posts.createdBy,
  scheduledBy: posts.scheduledBy,
  updatedBy: posts.updatedBy,
  version: posts.version,
  trashedAt: posts.trashedAt,
  trashedBy: posts.trashedBy,
  agentVia: posts.agentVia,
  createdAt: posts.createdAt,
  updatedAt: posts.updatedAt,
}

/** A text searched with ILIKE, its wildcards taken literally. */
const likeLiteral = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`)

/**
 * The one predicate of «Eliminati» (plan 09 Scelta 12): every read of the posts but
 * «Eliminati» itself and the library's uses leaves them out.
 */
export const notTrashed = isNull(posts.trashedAt)

/** A client archived: the night's clean-up leaves its posts alone. */
const workspaceNotArchived = sql`not exists (select 1 from workspaces w
  where w.organization_id = ${posts.organizationId} and w.id = ${posts.workspaceId}
    and w.archived_at is not null)`

type PostRow = Omit<
  PostRecord,
  | 'type'
  | 'status'
  | 'captionByPlatform'
  | 'options'
  | 'mediaIds'
  | 'cover'
  | 'targets'
  | 'labelIds'
> & {
  type: string
  status: string
  captionByPlatform: unknown
  options: unknown
}

const noteColumns = {
  id: postNotes.id,
  postId: postNotes.postId,
  authorId: postNotes.authorId,
  body: postNotes.body,
  createdAt: postNotes.createdAt,
}

const notesOf = (scope: PostScope, postId: string) =>
  and(
    eq(postNotes.organizationId, scope.organizationId),
    eq(postNotes.workspaceId, scope.workspaceId),
    eq(postNotes.postId, postId),
  )

const inScope = (scope: PostScope) =>
  and(eq(posts.organizationId, scope.organizationId), eq(posts.workspaceId, scope.workspaceId))

/**
 * Queries one after the other (prova 0.16.0, nota 17): a transaction holds one client, which runs
 * one query at a time; handing it several at once is deprecated in pg 8 and refused in pg 9.
 * Drizzle's queries start only when awaited, so none of them runs before its turn.
 */
async function inOrder<T extends readonly unknown[]>(queries: {
  [K in keyof T]: PromiseLike<T[K]>
}): Promise<T> {
  const out: unknown[] = []
  for (const query of queries) out.push(await query)
  return out as unknown as T
}

/** The files, covers, destinations and labels of the posts read, in one query each. */
async function complete(
  db: DbExecutor,
  organizationId: string,
  rows: PostRow[],
): Promise<PostRecord[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const [files, targets, labels] = await inOrder([
    db
      .select({
        postId: postMedia.postId,
        mediaId: postMedia.mediaId,
        coverMediaId: postMedia.coverMediaId,
        coverOffsetMs: postMedia.coverOffsetMs,
      })
      .from(postMedia)
      .where(and(eq(postMedia.organizationId, organizationId), inArray(postMedia.postId, ids)))
      .orderBy(asc(postMedia.postId), asc(postMedia.position)),
    db
      .select({
        postId: postTargets.postId,
        id: postTargets.id,
        accountId: postTargets.accountId,
        status: postTargets.status,
        fingerprint: postTargets.fingerprint,
        cancelledInPanel: sql<boolean>`coalesce((${postTargets.verification} -> ${CANCELLED_IN_PANEL_KEY}::text) = 'true'::jsonb, false)`,
      })
      .from(postTargets)
      .where(and(eq(postTargets.organizationId, organizationId), inArray(postTargets.postId, ids)))
      .orderBy(asc(postTargets.createdAt), asc(postTargets.id)),
    db
      .select({ postId: postLabels.postId, labelId: postLabels.labelId })
      .from(postLabels)
      .where(and(eq(postLabels.organizationId, organizationId), inArray(postLabels.postId, ids)))
      .orderBy(asc(postLabels.createdAt), asc(postLabels.labelId)),
  ])
  return rows.map((row) => {
    const own = files.filter((f) => f.postId === row.id)
    const first = own[0]
    const cover: PostCover | null =
      first?.coverMediaId != null
        ? { source: 'image', mediaId: first.coverMediaId }
        : first?.coverOffsetMs != null
          ? { source: 'frame', offsetMs: first.coverOffsetMs }
          : null
    return {
      ...row,
      // the check constraints keep the values inside the lists
      type: row.type as PostType,
      status: row.status as PostStatus,
      captionByPlatform: row.captionByPlatform as Partial<Record<Platform, string>>,
      options: row.options as PostOptions,
      mediaIds: own.map((f) => f.mediaId),
      cover,
      targets: targets
        .filter((t) => t.postId === row.id)
        .map((t): PostTargetRecord => ({
          id: t.id,
          accountId: t.accountId,
          status: t.status as PostStatus,
          fingerprint: t.fingerprint,
          cancelledInPanel: t.cancelledInPanel,
        })),
      labelIds: labels.filter((l) => l.postId === row.id).map((l) => l.labelId),
    }
  })
}

/** The destinations' states the panel may still move (plan 07 P2); the others are going out. */
const PANEL_REACH: readonly string[] = ['scheduled', 'preparing', 'ready', 'retrying', 'cancelled']

/** The destinations the worker has not started publishing: an archived client cancels them. */
const NOT_STARTED = ['scheduled', 'preparing', 'ready', 'retrying'] as const

/**
 * The destinations an account taken out of a client loses (Matteo 11/12): those not started,
 * and the paused ones, which a «Riprendi» would send to an account outside the client.
 */
const TAKEN_OFF = [...NOT_STARTED, 'paused'] as const
const TAKEN_OFF_SET: ReadonlySet<string> = new Set(TAKEN_OFF)

/**
 * The posts still to go out, all or in part: `partial` and `paused` too, a destination failed or
 * paused next to one still waiting (review L1).
 */
const STILL_GOING = ['scheduled', 'publishing', 'partial', 'paused'] as const

/**
 * The states of a post that take its place of the day (`posts_per_day`): going out or gone out,
 * all or in part (review R5). A post that did not go out, a draft or a cancelled one does not.
 */
const TAKES_ITS_DAY: readonly string[] = [
  'scheduled',
  'publishing',
  'paused',
  'published',
  'partial',
  'problem',
  'removed',
]

/**
 * The destinations the checks of a new post read (review R5): scheduled, on their way, paused,
 * or out (with a problem too). One that did not go out, a draft or a cancelled one used nothing
 * on Meta and is not a twin to avoid.
 */
const IN_HISTORY: readonly string[] = [
  'scheduled',
  'preparing',
  'ready',
  'publishing',
  'retrying',
  'unknown',
  'paused',
  'published',
  'verifying',
  'confirmed',
  'problem',
  'removed',
]
/** Of those, the ones out: what an archived client had out still counts on its accounts. */
const OUT: readonly string[] = ['published', 'verifying', 'confirmed', 'problem', 'removed']

/**
 * A new round of the worker on a destination the panel moves (plan 07 P2): the jobs of the old
 * one find nothing to do, and what was prepared on Meta, which holds the old files and text,
 * waits under `DISCARD_KEY` to be thrown away by the next preparation.
 */
const NEW_ROUND = {
  generation: sql`${postTargets.generation} + 1`,
  step: null,
  attempts: 0,
  claimedUntil: null,
  lastErrorCode: null,
  lastErrorMessage: null,
  // what a round of the worker noted (a «Riprova», a search) is of the old round
  verification: null,
  metaIds: sql`case
    when ${postTargets.metaIds} is null or (${postTargets.metaIds} - ${DISCARD_KEY}) = '{}'::jsonb
      then ${postTargets.metaIds}
    else jsonb_build_object(${DISCARD_KEY}::text, ${postTargets.metaIds} - ${DISCARD_KEY})
  end`,
  updatedAt: sql`now()`,
}

/**
 * A draft that holds nothing, in SQL (plan 09 Scelta 12): no file, no account, no internal note
 * and a text of blanks only. The date is the caller's to ask.
 */
function emptyDraftWhere(db: DbExecutor, organizationId: string): SQL[] {
  const none = (table: typeof postMedia | typeof postTargets | typeof postNotes) =>
    notExists(
      db
        .select({ one: sql`1` })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), eq(table.postId, posts.id))),
    )
  const blank = (text: SQL) => sql`coalesce(${text}, '') ~ '^[[:space:]]*$'`
  return [
    none(postMedia),
    none(postTargets),
    none(postNotes),
    blank(sql`${posts.caption}`),
    blank(sql`${posts.captionByPlatform}->>'instagram'`),
    blank(sql`${posts.captionByPlatform}->>'facebook'`),
  ]
}

export function drizzlePosts(db: DbExecutor, ids: IdGenerator): PostRepository {
  const findOne = async (scope: PostScope, postId: string, lock: boolean) => {
    const query = db
      .select(postColumns)
      .from(posts)
      .where(and(inScope(scope), eq(posts.id, postId)))
    const rows = lock ? await query.for('update') : await query
    const [post] = await complete(db, scope.organizationId, rows)
    return post ?? null
  }
  /** Posts in the panel's reach back to draft, without their fingerprints (D-70). */
  const backToDraft = async (scope: PostScope, postIds: string[], updatedBy: string) => {
    await db
      .update(posts)
      .set({ status: 'draft', updatedBy, version: sql`${posts.version} + 1` })
      .where(and(inScope(scope), inArray(posts.id, postIds)))
    await db
      .update(postTargets)
      .set({
        status: 'draft',
        fingerprint: null,
        ...NEW_ROUND,
        nextAttemptAt: null,
        recheckAt: null,
      })
      .where(
        and(
          eq(postTargets.organizationId, scope.organizationId),
          eq(postTargets.workspaceId, scope.workspaceId),
          inArray(postTargets.postId, postIds),
          // a second barrier: a destination out of the panel's reach is never touched
          inArray(postTargets.status, [...PANEL_REACH]),
        ),
      )
  }
  /** The destinations not started of posts already going out: cancelled, the posts' state again. */
  const cancelWaiting = async (scope: PostScope, postIds: string[]) => {
    const ofPosts = and(
      eq(postTargets.organizationId, scope.organizationId),
      eq(postTargets.workspaceId, scope.workspaceId),
      inArray(postTargets.postId, postIds),
    )
    await db
      .update(postTargets)
      .set({
        status: 'cancelled',
        generation: sql`${postTargets.generation} + 1`,
        claimedUntil: null,
        nextAttemptAt: null,
        recheckAt: null,
        updatedAt: sql`now()`,
      })
      .where(and(ofPosts, inArray(postTargets.status, NOT_STARTED)))
    const rows = await db
      .select({ postId: postTargets.postId, status: postTargets.status })
      .from(postTargets)
      .where(ofPosts)
    for (const postId of postIds) {
      const status = postStatusFromTargets(
        rows.filter((r) => r.postId === postId).map((r) => r.status as TargetStatus),
      )
      await db
        .update(posts)
        .set({ status })
        .where(
          and(
            inScope(scope),
            eq(posts.id, postId),
            sql`${posts.status} is distinct from ${status}`,
          ),
        )
    }
  }
  return {
    async originsOfTargets(organizationId, targetIds) {
      const ids = targetIds.filter((id) => UUID_RE.test(id))
      if (ids.length === 0) return []
      return db
        .select({
          postTargetId: postTargets.id,
          postId: posts.id,
          workspaceId: posts.workspaceId,
          caption: posts.caption,
        })
        .from(postTargets)
        .innerJoin(
          posts,
          and(
            eq(posts.organizationId, postTargets.organizationId),
            eq(posts.id, postTargets.postId),
          ),
        )
        .where(and(eq(postTargets.organizationId, organizationId), inArray(postTargets.id, ids)))
    },

    async insert(post) {
      const id = post.id ?? ids.newId()
      await db.insert(posts).values({ ...post, id, updatedBy: post.createdBy })
      return id
    },
    find: (scope, postId) => findOne(scope, postId, false),
    findForUpdate: (scope, postId) => findOne(scope, postId, true),
    async update(scope, postId, change, expectedVersion) {
      const [row] = await db
        .update(posts)
        .set({ ...change, version: sql`${posts.version} + 1` })
        .where(and(inScope(scope), eq(posts.id, postId), eq(posts.version, expectedVersion)))
        .returning({ version: posts.version })
      return row?.version ?? null
    },
    async listByWorkspace(scope, page) {
      const rows = await db
        .select(postColumns)
        .from(posts)
        .where(
          and(
            inScope(scope),
            notTrashed,
            page.status === undefined ? undefined : eq(posts.status, page.status),
            page.text === undefined
              ? undefined
              : sql`(${posts.caption} ilike ${`%${likeLiteral(page.text)}%`}
                     or exists (select 1 from jsonb_each_text(${posts.captionByPlatform}) c
                                where c.value ilike ${`%${likeLiteral(page.text)}%`}))`,
            page.before === undefined
              ? undefined
              : sql`(${posts.createdAt}, ${posts.id}) < (select b.created_at, b.id from ${posts} b
                     where b.organization_id = ${scope.organizationId}
                       and b.workspace_id = ${scope.workspaceId} and b.id = ${page.before})`,
          ),
        )
        .orderBy(desc(posts.createdAt), desc(posts.id))
        .limit(page.limit)
      return complete(db, scope.organizationId, rows)
    },
    async replaceMedia(scope, postId, mediaIds, cover) {
      await db
        .delete(postMedia)
        .where(
          and(
            eq(postMedia.organizationId, scope.organizationId),
            eq(postMedia.workspaceId, scope.workspaceId),
            eq(postMedia.postId, postId),
          ),
        )
      if (mediaIds.length === 0) return
      await db.insert(postMedia).values(
        mediaIds.map((mediaId, position) => ({
          ...scope,
          postId,
          position,
          mediaId,
          coverMediaId: position === 0 && cover?.source === 'image' ? cover.mediaId : null,
          coverOffsetMs: position === 0 && cover?.source === 'frame' ? cover.offsetMs : null,
        })),
      )
    },
    async replaceTargets(scope, postId, targets) {
      const ofPost = and(
        eq(postTargets.organizationId, scope.organizationId),
        eq(postTargets.workspaceId, scope.workspaceId),
        eq(postTargets.postId, postId),
      )
      // one row per account: the last one given wins
      const byAccount = new Map(targets.map((t) => [t.accountId, t]))
      const accountIds = [...byAccount.keys()]
      await db
        .delete(postTargets)
        .where(
          accountIds.length === 0
            ? ofPost
            : and(ofPost, notInArray(postTargets.accountId, accountIds)),
        )
      if (accountIds.length === 0) return
      await db
        .insert(postTargets)
        .values(
          [...byAccount.values()].map((t) => ({
            id: ids.newId(),
            ...scope,
            postId,
            ...t,
            nextAttemptAt: t.nextAttemptAt ?? null,
            recheckAt: t.recheckAt ?? null,
          })),
        )
        .onConflictDoUpdate({
          target: [postTargets.organizationId, postTargets.postId, postTargets.accountId],
          // never a row of another workspace's post: its key would not take this one
          setWhere: eq(postTargets.workspaceId, scope.workspaceId),
          set: {
            status: sql`excluded.status`,
            fingerprint: sql`excluded.fingerprint`,
            ...NEW_ROUND,
            nextAttemptAt: sql`excluded.next_attempt_at`,
            recheckAt: sql`excluded.recheck_at`,
          },
        })
    },
    async replaceLabels(scope, postId, labelIds) {
      await db
        .delete(postLabels)
        .where(
          and(
            eq(postLabels.organizationId, scope.organizationId),
            eq(postLabels.workspaceId, scope.workspaceId),
            eq(postLabels.postId, postId),
          ),
        )
      if (labelIds.length === 0) return
      await db
        .insert(postLabels)
        .values([...new Set(labelIds)].map((labelId) => ({ ...scope, postId, labelId })))
    },
    async delete(scope, postId) {
      const deleted = await db
        .delete(posts)
        .where(and(inScope(scope), eq(posts.id, postId)))
        .returning({ id: posts.id })
      return deleted.length > 0
    },
    async markAgent(scope, postId, via) {
      await db
        .update(posts)
        .set({ agentVia: via })
        .where(and(inScope(scope), eq(posts.id, postId)))
    },
    async setTrashed(scope, postId, trashed, updatedBy) {
      const rows = await db
        .update(posts)
        .set({
          trashedAt: trashed?.at ?? null,
          trashedBy: trashed?.by ?? null,
          ...(updatedBy === null ? {} : { updatedBy }),
          version: sql`${posts.version} + 1`,
        })
        .where(
          and(
            inScope(scope),
            eq(posts.id, postId),
            trashed === null ? isNotNull(posts.trashedAt) : notTrashed,
          ),
        )
        .returning({ id: posts.id })
      return rows.length > 0
    },
    async cleanupCandidates(organizationId, { now, trashedBefore, emptyBefore, limit }) {
      const ofAgency = and(eq(posts.organizationId, organizationId), workspaceNotArchived)
      const pick = { id: posts.id, workspaceId: posts.workspaceId }
      const [expired, empty, stale] = await inOrder([
        db
          .select(pick)
          .from(posts)
          .where(and(ofAgency, lt(posts.trashedAt, trashedBefore)))
          .orderBy(asc(posts.trashedAt), asc(posts.id))
          .limit(limit),
        db
          .select(pick)
          .from(posts)
          .where(
            and(
              ofAgency,
              notTrashed,
              eq(posts.status, 'draft'),
              isNull(posts.scheduledAt),
              lt(posts.updatedAt, emptyBefore),
              ...emptyDraftWhere(db, organizationId),
            ),
          )
          .orderBy(asc(posts.updatedAt), asc(posts.id))
          .limit(limit),
        db
          .select(pick)
          .from(posts)
          .where(
            and(
              ofAgency,
              notTrashed,
              eq(posts.status, 'draft'),
              // a draft with a date still to come waits for its date
              or(isNull(posts.scheduledAt), lte(posts.scheduledAt, now)),
              sql`exists (select 1 from workspaces w
                where w.organization_id = ${posts.organizationId} and w.id = ${posts.workspaceId}
                  and w.draft_retention_days is not null
                  and ${posts.updatedAt} < ${now}::timestamptz - make_interval(days => w.draft_retention_days))`,
            ),
          )
          .orderBy(asc(posts.updatedAt), asc(posts.id))
          .limit(limit),
      ])
      return { expired, empty, stale }
    },
    async lockSchedule(organizationId) {
      await db.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`posts_schedule:${organizationId}`}))`,
      )
    },
    async unscheduleAll(scope, updatedBy) {
      // also those in preparation (plan 07 P2); one being published goes on. The posts are
      // locked first, as `lockTarget` does: a step holding one is waited for, and the states of
      // the destinations are read after, in a statement of their own, so a step that has just
      // taken one as `publishing` is seen (a subquery of one UPDATE would read the old ones)
      const candidates = await db
        .select({ id: posts.id })
        .from(posts)
        .where(and(inScope(scope), inArray(posts.status, [...STILL_GOING])))
        .orderBy(posts.id)
        .for('update')
      if (candidates.length === 0) return []
      const candidateIds = candidates.map((r) => r.id)
      const targets = await db
        .select({ postId: postTargets.postId, status: postTargets.status })
        .from(postTargets)
        .where(
          and(
            eq(postTargets.organizationId, scope.organizationId),
            eq(postTargets.workspaceId, scope.workspaceId),
            inArray(postTargets.postId, candidateIds),
          ),
        )
        .orderBy(postTargets.id)
        .for('update')
      const going = new Set(
        targets.filter((t) => !PANEL_REACH.includes(t.status)).map((t) => t.postId),
      )
      // R7: of a post already going out, what has not started is cancelled, as the worker
      // would at its step; what is out or being published stays
      if (going.size > 0) await cancelWaiting(scope, [...going])
      const postIds = candidateIds.filter((id) => !going.has(id))
      if (postIds.length === 0) return []
      await backToDraft(scope, postIds, updatedBy)
      return postIds
    },
    async scheduledOnAccounts(scope, accountIds) {
      const ids = accountIds.filter((id) => UUID_RE.test(id))
      if (ids.length === 0) return []
      return db
        .selectDistinct({ postId: postTargets.postId, accountId: postTargets.accountId })
        .from(postTargets)
        .innerJoin(
          posts,
          and(
            eq(posts.organizationId, postTargets.organizationId),
            eq(posts.id, postTargets.postId),
          ),
        )
        .where(
          and(
            inScope(scope),
            inArray(posts.status, [...STILL_GOING]),
            eq(postTargets.organizationId, scope.organizationId),
            eq(postTargets.workspaceId, scope.workspaceId),
            inArray(postTargets.accountId, ids),
            inArray(postTargets.status, TAKEN_OFF),
          ),
        )
        .orderBy(postTargets.postId, postTargets.accountId)
    },
    async takeOffAccounts(scope, accountIds, updatedBy) {
      const ids = new Set(accountIds.filter((id) => UUID_RE.test(id)))
      if (ids.size === 0) return { drafted: [], cancelled: [] }
      const ofScope = and(
        eq(postTargets.organizationId, scope.organizationId),
        eq(postTargets.workspaceId, scope.workspaceId),
      )
      // the posts locked first, then their destinations read, as `unscheduleAll`
      const candidates = await db
        .select({ id: posts.id })
        .from(posts)
        .where(
          and(
            inScope(scope),
            inArray(posts.status, [...STILL_GOING]),
            exists(
              db
                .select({ one: sql`1` })
                .from(postTargets)
                .where(
                  and(
                    ofScope,
                    eq(postTargets.postId, posts.id),
                    inArray(postTargets.accountId, [...ids]),
                    inArray(postTargets.status, TAKEN_OFF),
                  ),
                ),
            ),
          ),
        )
        .orderBy(posts.id)
        .for('update')
      if (candidates.length === 0) return { drafted: [], cancelled: [] }
      const candidateIds = candidates.map((r) => r.id)
      const targets = await db
        .select({
          postId: postTargets.postId,
          accountId: postTargets.accountId,
          status: postTargets.status,
        })
        .from(postTargets)
        .where(and(ofScope, inArray(postTargets.postId, candidateIds)))
        .orderBy(postTargets.id)
        .for('update')
      const drafted: string[] = []
      const cancelled: { postId: string; accountId: string }[] = []
      for (const postId of candidateIds) {
        const own = targets.filter((t) => t.postId === postId)
        const off = own.filter((t) => ids.has(t.accountId) && TAKEN_OFF_SET.has(t.status))
        // a step took it meanwhile
        if (off.length === 0) continue
        // nothing out, and nothing else to go out: the post as a whole waits for a new choice
        const onlyThere = own.every((t) =>
          ids.has(t.accountId)
            ? PANEL_REACH.includes(t.status) || t.status === 'paused'
            : t.status === 'cancelled',
        )
        if (onlyThere) drafted.push(postId)
        else cancelled.push(...off.map((t) => ({ postId, accountId: t.accountId })))
      }
      if (drafted.length > 0) {
        // the draft keeps no destination outside the client, which the editor could not untick,
        // nor one a person cancelled, which would come back as chosen
        await db
          .delete(postTargets)
          .where(
            and(
              ofScope,
              inArray(postTargets.postId, drafted),
              or(
                inArray(postTargets.accountId, [...ids]),
                sql`coalesce((${postTargets.verification} -> ${CANCELLED_IN_PANEL_KEY}::text) = 'true'::jsonb, false)`,
              ),
            ),
          )
        await backToDraft(scope, drafted, updatedBy)
      }
      if (cancelled.length === 0) return { drafted, cancelled }
      const cancelledPosts = [...new Set(cancelled.map((c) => c.postId))]
      await db
        .update(postTargets)
        .set({
          status: 'cancelled',
          generation: sql`${postTargets.generation} + 1`,
          claimedUntil: null,
          nextAttemptAt: null,
          recheckAt: null,
          // as a person's «Annulla»: a save of the post leaves the account out (review M1)
          verification: { [CANCELLED_IN_PANEL_KEY]: true },
          updatedAt: sql`now()`,
        })
        .where(
          and(
            ofScope,
            inArray(postTargets.postId, cancelledPosts),
            inArray(postTargets.accountId, [...ids]),
            inArray(postTargets.status, TAKEN_OFF),
          ),
        )
      const rows = await db
        .select({ postId: postTargets.postId, status: postTargets.status })
        .from(postTargets)
        .where(and(ofScope, inArray(postTargets.postId, cancelledPosts)))
      for (const postId of cancelledPosts) {
        const status = postStatusFromTargets(
          rows.filter((r) => r.postId === postId).map((r) => r.status as TargetStatus),
        )
        // an editor open on the post reads it again before saving
        await db
          .update(posts)
          .set({ status, updatedBy, version: sql`${posts.version} + 1` })
          .where(and(inScope(scope), eq(posts.id, postId)))
      }
      return { drafted, cancelled }
    },
    async countScheduled(organizationId, { from, to }, excludePostId) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            // an archived client's posts never go out (D-70): they take no place of the day
            sql`not exists (select 1 from workspaces w where w.organization_id = ${posts.organizationId}
                  and w.id = ${posts.workspaceId} and w.archived_at is not null)`,
            notTrashed,
            inArray(posts.status, [...TAKES_ITS_DAY]),
            gte(posts.scheduledAt, from),
            lt(posts.scheduledAt, to),
            excludePostId === undefined ? undefined : ne(posts.id, excludePostId),
          ),
        )
      return row?.n ?? 0
    },
    async listInPeriod(organizationId, workspaceIds, { from, to, statuses, limit }) {
      if (workspaceIds.length === 0 || statuses.length === 0) return []
      const rows = await db
        .select(postColumns)
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.workspaceId, [...workspaceIds]),
            notTrashed,
            inArray(posts.status, [...statuses]),
            gte(posts.scheduledAt, from),
            lt(posts.scheduledAt, to),
          ),
        )
        .orderBy(asc(posts.scheduledAt), asc(posts.id))
        .limit(limit)
      return complete(db, organizationId, rows)
    },
    async listWithStatuses(organizationId, workspaceIds, statuses, limit) {
      if (workspaceIds.length === 0 || statuses.length === 0) return []
      const rows = await db
        .select(postColumns)
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.workspaceId, [...workspaceIds]),
            notTrashed,
            inArray(posts.status, [...statuses]),
            isNotNull(posts.scheduledAt),
          ),
        )
        // the red ones first (not out), so the limit cuts the amber ones, never them
        .orderBy(
          sql`case when ${posts.status} in ('failed', 'partial') then 0 else 1 end`,
          desc(posts.scheduledAt),
          desc(posts.id),
        )
        .limit(limit)
      return complete(db, organizationId, rows)
    },
    async listForCalendar(organizationId, workspaceIds, q) {
      if (workspaceIds.length === 0 || q.statuses.length === 0) return []
      const where = [
        eq(posts.organizationId, organizationId),
        inArray(posts.workspaceId, [...workspaceIds]),
        inArray(posts.status, [...q.statuses]),
        ...(q.period === 'trashed'
          ? [isNotNull(posts.trashedAt)]
          : q.period === 'undated'
            ? [notTrashed, eq(posts.status, 'draft'), isNull(posts.scheduledAt)]
            : [
                notTrashed,
                gte(posts.scheduledAt, q.period.from),
                lt(posts.scheduledAt, q.period.to),
              ]),
        ...(q.types.length > 0 ? [inArray(posts.type, [...q.types])] : []),
        ...(q.authorIds.length > 0 ? [inArray(posts.createdBy, [...q.authorIds])] : []),
      ]
      if (q.accountIds.length > 0)
        where.push(
          exists(
            db
              .select({ one: sql`1` })
              .from(postTargets)
              .where(
                and(
                  eq(postTargets.organizationId, organizationId),
                  eq(postTargets.postId, posts.id),
                  inArray(postTargets.accountId, [...q.accountIds]),
                ),
              ),
          ),
        )
      if (q.labelIds.length > 0)
        where.push(
          exists(
            db
              .select({ one: sql`1` })
              .from(postLabels)
              .where(
                and(
                  eq(postLabels.organizationId, organizationId),
                  eq(postLabels.postId, posts.id),
                  inArray(postLabels.labelId, [...q.labelIds]),
                ),
              ),
          ),
        )
      if (q.emptyOnly === true) where.push(...emptyDraftWhere(db, organizationId))
      const rows = await db
        .select(postColumns)
        .from(posts)
        .where(and(...where))
        .orderBy(
          ...(q.period === 'trashed'
            ? [desc(posts.trashedAt), desc(posts.id)]
            : q.period === 'undated'
              ? [desc(posts.updatedAt), desc(posts.id)]
              : [asc(posts.scheduledAt), asc(posts.id)]),
        )
        .limit(q.limit)
      return complete(db, organizationId, rows)
    },
    async listLatestDrafts(organizationId, workspaceIds, limit) {
      if (workspaceIds.length === 0) return []
      const rows = await db
        .select(postColumns)
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.workspaceId, [...workspaceIds]),
            notTrashed,
            eq(posts.status, 'draft'),
          ),
        )
        .orderBy(desc(posts.updatedAt), desc(posts.id))
        .limit(limit)
      return complete(db, organizationId, rows)
    },
    async countDrafts(organizationId, workspaceIds) {
      if (workspaceIds.length === 0) return 0
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.workspaceId, [...workspaceIds]),
            notTrashed,
            eq(posts.status, 'draft'),
          ),
        )
      return row?.n ?? 0
    },
    async activityOf(organizationId, workspaceIds, from) {
      if (workspaceIds.length === 0) return []
      // a post being published is still «in programma» (R18): it goes out now, so its time,
      // if already past, is the panel's moment
      const ahead = sql`(${posts.status} = 'scheduled' and ${posts.scheduledAt} >= ${from})
        or ${posts.status} = 'publishing'`
      const rows = await db
        .select({
          workspaceId: posts.workspaceId,
          scheduled: sql<number>`(count(*) filter (where ${ahead}))::int`,
          nextAt: sql<
            string | null
          >`min(greatest(${posts.scheduledAt}, ${from})) filter (where ${ahead})`,
          changedAt: sql<string>`max(${posts.updatedAt})`,
        })
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.workspaceId, [...workspaceIds]),
            notTrashed,
          ),
        )
        .groupBy(posts.workspaceId)
      // an aggregate comes back as text: the driver parses only the columns it knows
      return rows.map((r) => ({
        workspaceId: r.workspaceId,
        scheduled: r.scheduled,
        nextAt: r.nextAt === null ? null : new Date(r.nextAt),
        changedAt: new Date(r.changedAt),
      }))
    },
    async scheduledTargets(organizationId, workspaceIds, accountIds, from) {
      if (workspaceIds.length === 0 || accountIds.length === 0) return []
      return db
        .selectDistinct({
          postId: postTargets.postId,
          workspaceId: postTargets.workspaceId,
          accountId: postTargets.accountId,
        })
        .from(postTargets)
        .innerJoin(
          posts,
          and(
            eq(posts.organizationId, postTargets.organizationId),
            eq(posts.id, postTargets.postId),
          ),
        )
        .where(
          and(
            eq(postTargets.organizationId, organizationId),
            inArray(postTargets.workspaceId, [...workspaceIds]),
            inArray(postTargets.accountId, [...accountIds]),
            notTrashed,
            eq(posts.status, 'scheduled'),
            gte(posts.scheduledAt, from),
          ),
        )
    },
    async statuses(organizationId, postIds) {
      if (postIds.length === 0) return new Map()
      const rows = await db
        .select({ id: posts.id, status: posts.status })
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.id, [...postIds]),
            notTrashed,
          ),
        )
      return new Map(rows.map((r) => [r.id, r.status as PostStatus]))
    },
    async authors(organizationId, postIds) {
      if (postIds.length === 0) return new Map()
      const rows = await db
        .select({ id: posts.id, createdBy: posts.createdBy })
        .from(posts)
        .where(
          and(
            eq(posts.organizationId, organizationId),
            inArray(posts.id, [...postIds]),
            notTrashed,
          ),
        )
      return new Map(rows.map((r) => [r.id, r.createdBy]))
    },
    async publishingFacts({ organizationId, accountIds, at, excludePostId }) {
      const facts = {
        recentFingerprints: new Map<string, Set<string>>(),
        reelsLast24h: new Map<string, number>(),
        scheduledNear: new Map<string, number>(),
      }
      if (accountIds.length === 0) return facts
      const DAY = 24 * 60 * 60 * 1000
      const weekBefore = new Date(at.getTime() - 7 * DAY)
      const weekAfter = new Date(at.getTime() + 7 * DAY)
      const dayBefore = new Date(at.getTime() - DAY)
      // when it went out, or when it goes: a post out late after a «Riprova» counts then
      const when = sql<Date | null>`coalesce(${postTargets.publishedAt}, ${posts.scheduledAt})`
      const rows = await db
        .select({
          accountId: postTargets.accountId,
          fingerprint: postTargets.fingerprint,
          status: postTargets.status,
          type: posts.type,
          scheduledAt: when.mapWith(posts.scheduledAt),
        })
        .from(postTargets)
        .innerJoin(
          posts,
          and(
            eq(posts.organizationId, postTargets.organizationId),
            eq(posts.id, postTargets.postId),
          ),
        )
        .where(
          and(
            eq(postTargets.organizationId, organizationId),
            inArray(postTargets.accountId, [...accountIds]),
            inArray(postTargets.status, [...IN_HISTORY]),
            notTrashed,
            // as `countScheduled`: an archived client's posts never go out (D-70), but what it
            // had out is on the account
            or(
              inArray(postTargets.status, [...OUT]),
              sql`not exists (select 1 from workspaces w where w.organization_id = ${posts.organizationId}
                    and w.id = ${posts.workspaceId} and w.archived_at is not null)`,
            ),
            excludePostId === undefined ? undefined : ne(postTargets.postId, excludePostId),
            gte(when, weekBefore),
            lte(when, weekAfter),
          ),
        )
      for (const r of rows) {
        // one taken off still used the platform's day, but it is no twin: it is not there
        if (r.fingerprint !== null && r.status !== 'removed') {
          const set = facts.recentFingerprints.get(r.accountId) ?? new Set<string>()
          set.add(r.fingerprint)
          facts.recentFingerprints.set(r.accountId, set)
        }
        // the 24 hours before the instant, the instant included
        if (r.scheduledAt <= dayBefore || r.scheduledAt > at) continue
        facts.scheduledNear.set(r.accountId, (facts.scheduledNear.get(r.accountId) ?? 0) + 1)
        if (r.type === 'reel')
          facts.reelsLast24h.set(r.accountId, (facts.reelsLast24h.get(r.accountId) ?? 0) + 1)
      }
      return facts
    },
    async usingMedia(organizationId, mediaIds) {
      if (mediaIds.length === 0) return []
      const wanted = new Set(mediaIds)
      const ids = [...wanted]
      const rows = await db
        .select({
          mediaId: postMedia.mediaId,
          coverMediaId: postMedia.coverMediaId,
          postId: posts.id,
          status: posts.status,
          scheduledAt: posts.scheduledAt,
          timezone: posts.timezone,
          updatedAt: posts.updatedAt,
          trashed: sql<boolean>`${posts.trashedAt} is not null`,
        })
        .from(postMedia)
        .innerJoin(
          posts,
          and(eq(posts.organizationId, postMedia.organizationId), eq(posts.id, postMedia.postId)),
        )
        .where(
          and(
            eq(postMedia.organizationId, organizationId),
            or(inArray(postMedia.mediaId, ids), inArray(postMedia.coverMediaId, ids)),
          ),
        )
        // the order of `compareUses` (D-80.7, plan 07 Scelta 5): going out by date, drafts by
        // their last change, gone out by date (the latest first), the rest by their last change,
        // then the id; the sort of the use case makes sure of it
        .orderBy(
          sql`case when ${posts.trashedAt} is not null then 4
                   when ${posts.status} in ('scheduled', 'publishing', 'paused') then 0
                   when ${posts.status} = 'draft' then 1
                   when ${posts.status} in ('published', 'partial', 'problem', 'removed') then 2
                   else 3 end`,
          sql`case when ${posts.trashedAt} is null
                    and ${posts.status} in ('scheduled', 'publishing', 'paused')
                   then ${posts.scheduledAt} end asc nulls last`,
          sql`case when ${posts.trashedAt} is null
                    and ${posts.status} in ('published', 'partial', 'problem', 'removed')
                   then ${posts.scheduledAt} end desc nulls last`,
          sql`case when ${posts.trashedAt} is not null or ${posts.status} = 'draft'
                     or ${posts.status} not in ('scheduled', 'publishing', 'paused', 'published',
                                                'partial', 'problem', 'removed')
                   then ${posts.updatedAt} end desc nulls last`,
          asc(posts.id),
        )
      const uses = new Map<string, MediaUse & { mediaId: string }>()
      for (const r of rows)
        for (const mediaId of [r.mediaId, r.coverMediaId])
          if (mediaId !== null && wanted.has(mediaId))
            uses.set(`${mediaId}:${r.postId}`, {
              mediaId,
              postId: r.postId,
              status: r.status as PublishingPostStatus,
              scheduledAt: r.scheduledAt,
              timezone: r.timezone,
              updatedAt: r.updatedAt,
              trashed: r.trashed,
            })
      return [...uses.values()].sort(compareUses)
    },
    listNotes(scope, postId) {
      return db
        .select(noteColumns)
        .from(postNotes)
        .where(notesOf(scope, postId))
        .orderBy(asc(postNotes.createdAt), asc(postNotes.id))
    },
    async insertNote(scope, note) {
      const [row] = await db
        .insert(postNotes)
        .values({ ...scope, ...note })
        .returning(noteColumns)
      if (!row) throw new Error('the note was not written')
      return row
    },
    async findNote(scope, postId, noteId) {
      const [row] = await db
        .select(noteColumns)
        .from(postNotes)
        .where(and(notesOf(scope, postId), eq(postNotes.id, noteId)))
      return row ?? null
    },
    async deleteNote(scope, postId, noteId) {
      const rows = await db
        .delete(postNotes)
        .where(and(notesOf(scope, postId), eq(postNotes.id, noteId)))
        .returning({ id: postNotes.id })
      return rows.length > 0
    },
  }
}
