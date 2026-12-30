import type { CollaboratorStatus, Platform, PostType, PublishErrorCode } from '@app/domain'
import type { ConnectionCredentials, PlatformLoad } from './platform-connector.js'

export type { PlatformLoad } from './platform-connector.js'

// How a destination reaches its platform (ADR 019, spec §8.5; plan 07 Task 4). One
// implementation per platform, in `infrastructure/src/platforms/<name>/`: the posts module never
// knows what is behind an account. Every answer arrives classified, never as a platform error.

/**
 * The ids the platform gave so far, in the implementation's own shape: the worker saves them
 * as they are (`post_targets.meta_ids`) and hands them back at the next step.
 */
export type PublishMetaIds = Record<string, unknown>

/**
 * What became of a cover a publisher sends after the post (Facebook's reels, D-120.9), written
 * as `cover` in its ids: the one field of them the posts module reads, for the outcome. Any
 * other value reads as null; Facebook's `pending` (until the verification sends it) reads as
 * `failed` once the destination is past its verification («Segna come verificato», a «Riprova»).
 */
export const COVER_OUTCOMES = ['done', 'failed', 'no_permission'] as const
export type CoverOutcome = (typeof COVER_OUTCOMES)[number]

export function coverOutcomeOf(
  ids: PublishMetaIds | null,
  /** the destination is past its verification: a cover still waiting never went up */
  settled = false,
): CoverOutcome | null {
  const cover = ids?.['cover']
  if (settled && cover === 'pending') return 'failed'
  return COVER_OUTCOMES.find((c) => c === cover) ?? null
}

/**
 * The collaborators a publisher invited with the post (D-125), written as `collaborators` in
 * its ids when it makes the container that carries them: the names, and whether the platform
 * refused them (the post then went out without, `dropped` with the platform's code). The posts
 * module reads it for the outcome and for the reading of the answers.
 */
export interface SentCollaborators {
  names: string[]
  dropped: { platformCode: string | null } | null
}

export function sentCollaboratorsOf(ids: PublishMetaIds | null): SentCollaborators | null {
  const raw = ids?.['collaborators']
  if (typeof raw !== 'object' || raw === null) return null
  const { names, dropped } = raw as { names?: unknown; dropped?: unknown }
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string') || names.length === 0)
    return null
  const code =
    typeof dropped === 'object' && dropped !== null
      ? (dropped as { platformCode?: unknown }).platformCode
      : undefined
  return {
    names,
    dropped:
      dropped === null || dropped === undefined
        ? null
        : { platformCode: typeof code === 'string' ? code : null },
  }
}

/** What a destination publishes, already decided by the post, its rules and its choices. */
export interface PublishTarget {
  targetId: string
  account: {
    platform: Platform
    externalId: string
    pageId: string | null
    /** The connection's permissions at the last check; null: never read (D-120.9). */
    scopes: readonly string[] | null
  }
  /** The connection's token, opened for this step only: never logged, never saved. */
  credentials: ConnectionCredentials
  type: PostType
  /** Facebook: a reel beyond its length goes out as a plain video (choice `publish_as_video`). */
  asVideo: boolean
  /** The text this destination publishes (`publishedCaption`); '' for a story. */
  caption: string
  /** Reels: also in the feed of the followers (§9.1). */
  shareToFeed: boolean
  /** The usernames to invite (D-125): only for Instagram's photos, carousels and reels. */
  collaborators: readonly string[]
  /** null before the first call. */
  metaIds: PublishMetaIds | null
  /** The published post, once `publish` gave it. */
  externalPostId: string | null
}

/**
 * A file of the post, in its order: a public address the platform downloads (`/m/*`). A video
 * also has its bytes, for a platform that takes them (ADR 030): `open` streams it from the
 * storage each time it is asked, never whole in memory; null when the copy is gone.
 */
export type PublishFile =
  | { kind: 'image'; url: string }
  | { kind: 'video'; url: string; open: () => Promise<VideoBytes | null> }

/** A stored video as a stream: read it to the end, or stop iterating it, to release the file. */
export interface VideoBytes {
  body: AsyncIterable<Uint8Array>
  size: number
}

export interface PublishFiles {
  items: PublishFile[]
  /**
   * The reel's cover: an image to download, or the frame at an offset; null: the platform's.
   * `read`: the image's bytes, for a platform that takes them rather than an address
   * (Facebook's `thumbnails`, D-120.9); null when the copy is gone.
   */
  cover: { url: string; read: () => Promise<CoverImage | null> } | { offsetMs: number } | null
}

/** The bytes of a cover, read from the storage when the platform asks for them. */
export interface CoverImage {
  bytes: Uint8Array
  contentType: string
}

export interface StepContext {
  /** The job's signal: a stopped worker aborts the call. */
  signal: AbortSignal
  /** Saves the ids after every call, before the next one (§8.5), so a step resumes there. */
  saveIds(ids: PublishMetaIds): Promise<void>
}

/**
 * The account's quota of posts as the step read it (Instagram's `content_publishing_limit`),
 * counting the post this step published: the worker tells when it is nearly over.
 */
export interface PlatformQuota {
  used: number
  total: number
  /** the length of the quota's window */
  windowSeconds: number
}

/** The last answer's counters, opaque to the posts module, and how close the limits are. */
export interface StepUsage {
  usage: unknown
  load: PlatformLoad
  /** Only when the step read it. */
  quota?: PlatformQuota
}

/**
 * `wait`: the platform is still working on the files (`processing`) or the account has no posts
 * left in its window (`quota`): try again at `retryAt`, without counting an attempt.
 * `expired`: what was prepared is gone (an Instagram container after 24 hours): prepare again.
 */
export type StepResult =
  | (StepUsage & {
      outcome: 'done'
      metaIds: PublishMetaIds
      /** Set by `publish`. */
      externalPostId: string | null
      permalink: string | null
    })
  | (StepUsage & {
      outcome: 'wait'
      metaIds: PublishMetaIds
      reason: 'processing' | 'quota'
      retryAt: Date
    })
  | (StepUsage & { outcome: 'expired'; metaIds: PublishMetaIds })

/** A post found on the account by the uncertain search (§9.5). */
export interface FoundPost {
  externalPostId: string
  permalink: string | null
  publishedAt: Date
}

/**
 * `pending`: the platform is still processing it (look again later); `problem`: it failed or it
 * is not of the right type (§9.6); `gone`: it came out, and the platform no longer has it while
 * the account answers and its other posts are read, so it was taken off. `metaIds`: the ids
 * changed by the check (the cover sent after the post, review R5), saved with its outcome.
 */
export type VerifyResult = StepUsage & { metaIds?: PublishMetaIds } & (
    | { outcome: 'confirmed'; permalink: string | null }
    | { outcome: 'pending' }
    | { outcome: 'gone' }
    | { outcome: 'problem'; reason: 'not_found' | 'failed' | 'wrong_type' }
  )

/** A post already out, for the later looks at whether it is still there. */
export interface PublishedRef {
  externalPostId: string
  type: PostType
  /** as `PublishTarget.asVideo` */
  asVideo: boolean
  /** already known as gone: only looked for among the latest posts, never read by itself */
  listedOnly?: boolean
}

/** By `externalPostId`; a post in neither list could not be told, and says nothing. */
export type StillThere = StepUsage & { there: string[]; gone: string[] }

/** What a round of the verification gives the publisher besides the destination. */
export interface VerifyContext {
  /**
   * The cover's bytes (Facebook's reels, D-120.9 and review R5), read from the storage only
   * when the publisher asks; null: none chosen, or the copy is gone.
   */
  readCover(): Promise<CoverImage | null>
  /** No round comes after this one: what still waits is settled now. */
  lastRound: boolean
}

/**
 * A call that did not work. `transient`: try again later (`retryAt` when the platform said);
 * `permanent`: the destination fails with `code`; `uncertain`: the post may be out, search
 * before anything else (§9.5).
 */
export class PublishError extends Error {
  readonly kind: 'transient' | 'permanent' | 'uncertain'
  readonly code: PublishErrorCode
  /** The platform's own code (`code` or `code/subcode`), for `target_attempts`. */
  readonly platformCode: string | null
  readonly retryAt: Date | null
  readonly load: PlatformLoad | null
  /**
   * With `media_unreachable`, the kind of file the platform could not fetch; null when the answer
   * does not say (a video and its cover in one call).
   */
  readonly unreachable: PublishFile['kind'] | null
  /** With `media_unreachable`: the platform gives the same code when it refuses the file itself. */
  readonly maybeFile: boolean

  constructor(fields: {
    kind: PublishError['kind']
    code: PublishErrorCode
    platformCode?: string | null
    retryAt?: Date | null
    load?: PlatformLoad | null
    unreachable?: PublishFile['kind'] | null
    maybeFile?: boolean
  }) {
    super(`publishing failed: ${fields.kind} ${fields.code}`)
    this.name = 'PublishError'
    this.kind = fields.kind
    this.code = fields.code
    this.platformCode = fields.platformCode ?? null
    this.retryAt = fields.retryAt ?? null
    this.load = fields.load ?? null
    this.unreachable = fields.unreachable ?? null
    this.maybeFile = fields.maybeFile ?? false
  }
}

/** The invited collaborators of a published post and their answer, as the platform said (D-125). */
export type CollaboratorsRead = StepUsage & {
  people: { username: string; status: CollaboratorStatus }[]
}

export interface PlatformPublisher {
  /** Everything before the post goes out: uploads, containers, waits for the processing. */
  prepare(target: PublishTarget, files: PublishFiles, ctx: StepContext): Promise<StepResult>
  /**
   * The call that publishes. Never repeated by itself: a timeout is `uncertain`. The files are
   * those of `prepare`: a Facebook photo or video goes out in one call that fetches its file.
   */
  publish(target: PublishTarget, files: PublishFiles, ctx: StepContext): Promise<StepResult>
  /**
   * Throws away what `prepare` left on the platform and never published, after the post was
   * changed (plan 07, P2): Facebook's unpublished photos and videos. Only for a destination in
   * `preparing` or `ready`; what is already gone counts as thrown away, and a step that may have
   * published answers `uncertain`. The caller then starts the next round from empty `metaIds`:
   * what was prepared holds the old files and text (an Instagram container too).
   */
  discard(target: PublishTarget, signal: AbortSignal): Promise<void>
  /**
   * The post of this destination on the account, published from `since` to 10 minutes later.
   * `exclude`: the posts other destinations of the account already are (review R3), never taken
   * for this one. More than one post that fits, and none of them surely this one's: null, so a
   * person looks at the profile rather than a wrong «Pubblicato».
   */
  findPublished(
    target: PublishTarget,
    since: Date,
    signal: AbortSignal,
    exclude?: readonly string[],
  ): Promise<FoundPost | null>
  /**
   * The ids a «Riprova» starts from after an uncertain call never found on the account
   * (`uncertain_not_found`, §9.5; review R2): what of the old round is safe to keep. Instagram
   * keeps its container, which Meta never publishes twice; Facebook starts a new round, since
   * the mark of its call would make every preparation uncertain. null: a new round.
   */
  idsAfterNotFound(metaIds: PublishMetaIds | null): PublishMetaIds | null
  /**
   * Whether the published post exists, of the right type and done processing (§9.6). With
   * `ctx` (the rounds of `target.verify`), what waits for the processing goes now: Facebook's
   * reel cover. Without it (the uncertain search) only a read.
   */
  verify(target: PublishTarget, signal: AbortSignal, ctx?: VerifyContext): Promise<VerifyResult>
  /**
   * Which of these posts of the account (no stories: they go by themselves) are still on it,
   * long after they came out. One is `gone` only when the account answers and its other posts are
   * read. Only reads; an account that does not answer leaves as a `PublishError`.
   */
  stillThere(
    account: Pick<PublishTarget, 'account' | 'credentials'>,
    posts: readonly PublishedRef[],
    signal: AbortSignal,
  ): Promise<StillThere>
  /**
   * The answers of the collaborators invited with the published post (D-125); only a read.
   * Left out by a platform without collaborators. Errors leave as `PublishError`.
   */
  readCollaborators?(target: PublishTarget, signal: AbortSignal): Promise<CollaboratorsRead>
}

/** The platforms this process can publish on; one left out has no publisher here. */
export type PlatformPublishers = { readonly [P in Platform]?: PlatformPublisher }
