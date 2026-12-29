import { can, displayName, type OrgActor, type TargetStatus, type TargetStep } from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { AuditAction } from '../ports/audit-log.js'
import type { Logger } from '../ports/logger.js'
import { coverOutcomeOf, type CoverOutcome } from '../ports/platform-publisher.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import type { CheckPostDeps } from '../rules/index.js'
import { openPosts, postNotFound } from './common.js'
import { outcomePreview, type OutcomePreviewDto } from './outcome-preview.js'
import { collaboratorsOutcomeOf, type CollaboratorsOutcomeDto } from './publishing/collaborators.js'

// The page of the outcome (plan 07 Task 9, Scelta 6): every destination of a post with its link
// or its reason, and the activity, from the log and from the calls to the platform. Every member
// of the workspace reads it, as the post (`workspace.view`). Codes only: the panel says them in
// words, and nothing of Meta's own messages leaves the server.

export interface DestinationOutcomeDto {
  accountId: string
  status: TargetStatus
  permalink: string | null
  publishedAt: string | null
  verifiedAt: string | null
  /** when Feedway noticed it was taken off; null: it was not */
  removedAt: string | null
  /** Feedway's code of the last error (`PUBLISH_ERROR_CODES`, `too_late`, `uncertain_not_found`) */
  errorCode: string | null
  /** why a destination is `problem` (§9.6): `not_found`, `failed`, `wrong_type`, `still_processing`, `no_access` */
  problem: string | null
  /** the next try of a destination `retrying` */
  nextAttemptAt: string | null
  /** the reel's cover sent after the post (Facebook, D-120.9); null: none, or not sent */
  cover: CoverOutcome | null
  /** Instagram's invitations sent with the post and their answers (D-125); null: none */
  collaborators: CollaboratorsOutcomeDto | null
}

/** What the activity tells, from the log of the panel or from the calls of the worker. */
export const ACTIVITY_KINDS = [
  'post.created',
  'post.updated',
  'post.scheduled',
  'post.published_now',
  'post.unscheduled',
  'post.cancelled',
  'post.retried',
  'post.republished',
  'post.verified_manually',
  'post.target_cancelled',
  'post.resumed',
  'post.target_failed',
  'post.target_removed',
  'target.published',
  'target.failed',
  'target.uncertain',
] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

export interface ActivityDto {
  at: string
  kind: ActivityKind
  /** who did it in the panel; null for the worker */
  actorName: string | null
  /** the agent through which they did it («Matteo, con Claude»); null: in the panel */
  via: string | null
  /** the destination it is about, when it is about one */
  accountId: string | null
  errorCode: string | null
}

export interface PostOutcomeDto {
  destinations: DestinationOutcomeDto[]
  /**
   * the post as each account received it (plan 08 Task 10); null: read from the post itself,
   * or not asked
   */
  preview: OutcomePreviewDto | null
  /** the latest first */
  activity: ActivityDto[]
}

/** Enough for a post's whole life: a few saves, a few tries on each account. */
const ACTIVITY_MAX = 50

const POST_ACTIONS = new Set<string>(ACTIVITY_KINDS.filter((k) => k.startsWith('post.')))

/** The reason of `problem`, as the verification saved it. */
function problemOf(status: TargetStatus, verification: unknown): string | null {
  if (status !== 'problem' || typeof verification !== 'object' || verification === null) return null
  const reason = (verification as { reason?: unknown }).reason
  return typeof reason === 'string' ? reason : null
}

/** A call and the worker's entry written in the same step are a few moments apart at most. */
const SAME_MOMENT_MS = 60_000

/**
 * The entries of the log and the calls to the platform, together. A refusal of the platform is
 * told by its call, with the platform's name; the worker's `post.target_failed` of the same
 * moment, for the same account and code, then says nothing more. Without a call (too late, a
 * file, the token), the worker's entry tells it (D-120.8).
 */
export function activityOf(fromLog: ActivityDto[], fromCalls: ActivityDto[]): ActivityDto[] {
  const refused = fromCalls.filter((c) => c.kind === 'target.failed')
  const sameMoment = (a: ActivityDto, b: ActivityDto) =>
    Math.abs(Date.parse(a.at) - Date.parse(b.at)) <= SAME_MOMENT_MS
  const told = fromLog.filter(
    (e) =>
      e.kind !== 'post.target_failed' ||
      !refused.some(
        (c) => c.accountId === e.accountId && c.errorCode === e.errorCode && sameMoment(c, e),
      ),
  )
  return [...told, ...fromCalls]
}

/** A look at a post already out that went wrong is not a post that did not go out. */
const PUBLISHING_STEPS = new Set<TargetStep>(['prepare', 'publish'])

const ATTEMPT_KIND: Record<string, ActivityKind | undefined> = {
  permanent: 'target.failed',
  uncertain: 'target.uncertain',
}

export async function getPostOutcome(
  deps: { uow: UnitOfWork; logger: Logger } & Omit<CheckPostDeps, 'uow'>,
  actor: OrgActor,
  input: {
    workspaceId: string
    postId: string
    /** false: without the versions (the page's own reads while something moves) */
    preview?: boolean
  },
): Promise<PostOutcomeDto> {
  return deps.uow.run(
    { organizationId: actor.organizationId, userId: actor.userId },
    async (tx) => {
      const { current, scope } = await openPosts(tx, actor, input.workspaceId, { write: false })
      if (!isUuid(input.postId)) throw postNotFound()
      const post = await tx.posts.find(scope, input.postId)
      if (!post) throw postNotFound()
      const targets = await tx.publishing.targetsOfPost(scope.organizationId, post.id)
      // one query at a time: the transaction has one connection
      const entries = await tx.audit.listForOrganization({
        organizationId: scope.organizationId,
        workspaceId: scope.workspaceId,
        entity: 'post',
        entityId: post.id,
        limit: ACTIVITY_MAX,
      })
      const attempts = await tx.publishing.attemptsOfPost(
        scope.organizationId,
        post.id,
        ACTIVITY_MAX,
      )
      // the authors are or were people of the agency: they wrote on its post
      const people = new Map(
        (
          await tx.users.summaries([
            ...new Set(entries.flatMap((e) => (e.actorId === null ? [] : [e.actorId]))),
          ])
        ).map((u) => [u.id, u.anonymizedAt === null ? displayName(u) : null]),
      )
      const fromLog = entries
        .filter((e) => POST_ACTIONS.has(e.action))
        .map((e): ActivityDto => ({
          at: e.createdAt.toISOString(),
          kind: e.action as ActivityKind & AuditAction,
          actorName: e.actorId === null ? null : (people.get(e.actorId) ?? null),
          via: e.source === 'mcp' && typeof e.data['via'] === 'string' ? e.data['via'] : null,
          accountId: typeof e.data['accountId'] === 'string' ? e.data['accountId'] : null,
          errorCode:
            e.action === 'post.target_failed' && typeof e.data['code'] === 'string'
              ? e.data['code']
              : null,
        }))
      const fromCalls = attempts.flatMap((a): ActivityDto[] => {
        const kind =
          a.outcome === 'done'
            ? a.step === 'publish'
              ? 'target.published'
              : undefined
            : PUBLISHING_STEPS.has(a.step)
              ? ATTEMPT_KIND[a.outcome]
              : undefined
        if (!kind) return []
        return [
          {
            at: a.createdAt.toISOString(),
            kind,
            actorName: null,
            via: null,
            accountId: a.accountId,
            errorCode: a.errorCode,
          },
        ]
      })
      // the page reads itself again every 10 s while something moves: the versions only once
      const preview =
        input.preview === false
          ? null
          : await outcomePreview(tx, deps, {
              actor: current,
              post,
              targets,
              mayReadFiles: can(current, 'media.upload', scope),
            })
      return {
        preview,
        destinations: targets.map((t) => ({
          accountId: t.accountId,
          status: t.status,
          // a post taken off has no page any more
          permalink: t.status === 'removed' ? null : t.permalink,
          publishedAt: t.publishedAt?.toISOString() ?? null,
          verifiedAt: t.verifiedAt?.toISOString() ?? null,
          removedAt: t.removedAt?.toISOString() ?? null,
          errorCode: t.lastErrorCode,
          problem: problemOf(t.status, t.verification),
          nextAttemptAt: t.status === 'retrying' ? (t.nextAttemptAt?.toISOString() ?? null) : null,
          cover:
            t.status === 'removed'
              ? null
              : coverOutcomeOf(t.metaIds, t.status !== 'published' && t.status !== 'verifying'),
          collaborators: collaboratorsOutcomeOf(t),
        })),
        activity: activityOf(fromLog, fromCalls)
          .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
          .slice(0, ACTIVITY_MAX),
      }
    },
  )
}
