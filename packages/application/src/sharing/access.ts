import {
  SHARE_PASSWORD_MAX_LENGTH,
  clientPostState,
  clientViewMonths,
  dayBounds,
  instantToZoned,
  storedTimeZone,
} from '@app/domain'
import { getClientLogoKey } from '../accounts/index.js'
import { isUuid } from '../identity/index.js'
import { linkInsightsThumbnailKey } from '../insights/index.js'
import { getMediaForPosts, readCopy } from '../media/index.js'
import type { ByteRange, MediaFile } from '../media/index.js'
import type { Clock } from '../ports/clock.js'
import type { PasswordHasher } from '../ports/password-hasher.js'
import type { RateLimiter } from '../ports/rate-limiter.js'
import type { ShareCookies } from '../ports/share-cookies.js'
import type { Storage, StoredObject } from '../ports/storage.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { activeShareLink } from './active.js'
import type { ResolvedShareLink } from './resolve.js'
import { getClientView, type ClientView, type ClientViewPost } from './view.js'

// What the public page reads past the token (plan 10 Task 5, P2 and P3): whether the link opens
// or asks for its password, the password itself, and the files and logos it shows. Each read
// checks the link again in the agency's scope, so a revocation closes the pictures at once.

/** How long a right password opens the link in that browser (P3). */
export const SHARE_SESSION_MS = 12 * 60 * 60 * 1000
/** Wrong or right, the attempts at a password: per link and per address, in 15 minutes (P3). */
export const SHARE_PASSWORD_LIMITS = {
  perLink: 10,
  perAddress: 30,
  windowMs: 15 * 60 * 1000,
} as const

/** `locked`: the link has a password and the browser has no valid cookie for it. */
export type ShareAccess = 'open' | 'locked' | 'gone'

export interface ShareAccessDeps {
  uow: UnitOfWork
  clock: Clock
  shareCookies: ShareCookies
}

/** Whether the page, its files and its logos open for a browser with that cookie. */
export async function checkShareAccess(
  deps: ShareAccessDeps,
  link: ResolvedShareLink,
  cookie: string | null,
): Promise<ShareAccess> {
  if (link.state !== 'active') return 'gone'
  const { organizationId } = link
  return deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const now = deps.clock.now()
    const active = await activeShareLink(tx, link, now)
    if (!active) return 'gone'
    const { record } = active
    if (record.passwordHash === null) return 'open'
    // no cookie is an empty one: it never verifies
    const valid = deps.shareCookies.verify(
      cookie ?? '',
      { linkId: record.id, version: record.passwordVersion },
      now,
    )
    return valid ? 'open' : 'locked'
  })
}

export type ShareUnlock =
  | { kind: 'gone' }
  | { kind: 'limited'; retryAfterMs: number }
  | { kind: 'wrong' }
  /** cookie null: the link has no password, nothing to remember */
  | { kind: 'open'; cookie: string | null; expiresAt: Date | null }

/**
 * The password of the link, sent by its form. Every attempt counts against the link and the
 * address before the hash is checked, so guessing costs the same whatever the answer.
 */
export async function unlockShareLink(
  deps: ShareAccessDeps & { passwords: PasswordHasher; rateLimiter: RateLimiter },
  link: ResolvedShareLink,
  input: { password: string; address: string | null },
): Promise<ShareUnlock> {
  if (link.state !== 'active') return { kind: 'gone' }
  const { organizationId } = link
  const now = deps.clock.now()
  const found = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const active = await activeShareLink(tx, link, now)
    return active && { hash: active.record.passwordHash, version: active.record.passwordVersion }
  })
  if (!found) return { kind: 'gone' }
  if (found.hash === null) return { kind: 'open', cookie: null, expiresAt: null }
  const { perLink, perAddress, windowMs } = SHARE_PASSWORD_LIMITS
  const byLink = await deps.rateLimiter.hit(`share-password:link:${link.linkId}`, perLink, windowMs)
  const byAddress = await deps.rateLimiter.hit(
    `share-password:ip:${input.address ?? 'unknown'}`,
    perAddress,
    windowMs,
  )
  if (!byLink.allowed || !byAddress.allowed)
    return {
      kind: 'limited',
      retryAfterMs: Math.max(
        byLink.allowed ? 0 : byLink.retryAfterMs,
        byAddress.allowed ? 0 : byAddress.retryAfterMs,
      ),
    }
  // a password longer than any allowed one is never hashed: argon2 on a megabyte is work
  const right =
    input.password.length > 0 &&
    input.password.length <= SHARE_PASSWORD_MAX_LENGTH &&
    (await deps.passwords.verify(found.hash, input.password))
  if (!right) return { kind: 'wrong' }
  const expiresAt = new Date(now.getTime() + SHARE_SESSION_MS)
  return {
    kind: 'open',
    cookie: deps.shareCookies.sign({
      linkId: link.linkId,
      version: found.version,
      expiresAt,
    }),
    expiresAt,
  }
}

/** One post of the view, for its own page; null when the link does not show it. */
export async function getClientViewPost(
  deps: { uow: UnitOfWork; clock: Clock },
  link: ResolvedShareLink,
  postId: string,
): Promise<{ view: ClientView; post: ClientViewPost } | null> {
  if (!isUuid(postId)) return null
  const view = await getClientView(deps, link)
  const post = view?.months.flatMap((m) => m.posts).find((p) => p.id === postId)
  return view && post ? { view, post } : null
}

export interface ShareFileDeps {
  uow: UnitOfWork
  clock: Clock
  storage: Storage
}

const COPIES = {
  jpg: { purpose: 'thumbnail', mime: 'image/jpeg' },
  mp4: { purpose: 'preview', mime: 'video/mp4' },
} as const

/**
 * A file of a post the link shows (P2, P10): its `thumbnail` (`jpg`) or, for a video, its
 * `preview` (`mp4`). null for anything else: previews off, a file of a post the link does not
 * show (another client, a draft, «Eliminati», a month out of the view), a deleted file.
 */
export async function readShareFile(
  deps: ShareFileDeps,
  link: ResolvedShareLink,
  input: { mediaId: string; ext: 'jpg' | 'mp4'; range: ByteRange | null },
): Promise<MediaFile | null> {
  if (link.state !== 'active' || !isUuid(input.mediaId)) return null
  const { organizationId, workspaceId } = link
  const scope = { organizationId, workspaceId }
  const wanted = COPIES[input.ext]
  const variant = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const now = deps.clock.now()
    const active = await activeShareLink(tx, link, now)
    if (!active?.record.options.previews) return null
    const { options } = active.record
    const timeZone = storedTimeZone(active.organization.settings)
    const months = clientViewMonths(instantToZoned(now, timeZone).localDate, options.nextDays)
    const first = months[0]
    const last = months.at(-1)
    if (!first || !last) return null
    const { start, end } = dayBounds(first.from, last.to, timeZone)
    const uses = await tx.posts.usingMedia(organizationId, [input.mediaId])
    let shown = false
    for (const use of uses) {
      if (use.trashed || use.mediaId !== input.mediaId) continue
      // the post read in the client's scope: a post of another client is not found
      const post = await tx.posts.find(scope, use.postId)
      if (!post?.scheduledAt) continue
      // a file of the post, or the photo chosen as a reel's cover (only its thumbnail)
      const cover =
        post.type === 'reel' &&
        post.cover?.source === 'image' &&
        post.cover.mediaId === input.mediaId &&
        input.ext === 'jpg'
      if (!post.mediaIds.includes(input.mediaId) && !cover) continue
      if (post.scheduledAt < start || post.scheduledAt >= end) continue
      const state = clientPostState(post.status, post.scheduledAt, now)
      if (state === null || (state === 'published' && !options.published)) continue
      shown = true
      break
    }
    if (!shown) return null
    const file = (await getMediaForPosts(tx, scope, [input.mediaId])).get(input.mediaId)
    if (!file || file.status === 'deleted') return null
    if (input.ext === 'mp4' && file.kind !== 'video') return null
    const variants = await tx.media.variantsOf(organizationId, [input.mediaId])
    return variants.find((v) => v.purpose === wanted.purpose && v.mime === wanted.mime) ?? null
  })
  return variant && readCopy(deps.storage, variant, input.range)
}

/**
 * The logo of the agency or of the client (P11: the picture of its first profile), 256 px
 * WebP; null without one.
 */
export async function readShareLogo(
  deps: ShareFileDeps,
  link: ResolvedShareLink,
  which: 'agency' | 'client',
): Promise<{ object: StoredObject; hash: string } | null> {
  if (link.state !== 'active') return null
  const { organizationId, workspaceId } = link
  const key = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    if (!(await activeShareLink(tx, link, deps.clock.now()))) return null
    return which === 'agency'
      ? tx.branding.logoKey(organizationId)
      : getClientLogoKey(tx, { organizationId, workspaceId })
  })
  if (key === null) return null
  const object = await deps.storage.get(`${key}.webp`)
  return object ? { object, hash: key.slice(key.lastIndexOf('/') + 1) } : null
}

/**
 * The thumbnail of a best post among the link's statistics (plan 12b): only with the client's
 * switch on, of an account the link shows; null otherwise, the same for every case.
 */
export async function readShareInsightsThumbnail(
  deps: ShareFileDeps,
  link: ResolvedShareLink,
  statsId: string,
): Promise<StoredObject | null> {
  if (link.state !== 'active') return null
  const { organizationId, workspaceId } = link
  const key = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const now = deps.clock.now()
    const active = await activeShareLink(tx, link, now)
    if (!active) return null
    const timeZone = storedTimeZone(active.organization.settings)
    return linkInsightsThumbnailKey(
      tx,
      {
        organizationId,
        workspaceId,
        workspaceName: active.workspace.name,
        organizationSettings: active.organization.settings,
        timeZone,
        today: instantToZoned(now, timeZone).localDate,
      },
      statsId,
    )
  })
  return key === null ? null : deps.storage.get(key)
}
