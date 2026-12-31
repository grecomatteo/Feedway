import type { CopyRequest, ImageHost, RuleReport } from '@app/domain'
import { publishCopiesOf, requestPublishCopies } from '../../media/index.js'
import type { CoverImage, PublishFile, PublishFiles } from '../../ports/platform-publisher.js'
import type { Storage } from '../../ports/storage.js'
import type { PostRecord } from '../../ports/posts.js'
import type { PublishingTargetRecord } from '../../ports/publishing.js'
import type { Tx } from '../../ports/tx.js'
import { checkPostInTx, publishFilesOfPost } from '../../rules/index.js'
import { toCheckInput } from '../to-check-input.js'
import { publicFileUrl, publisherOf, type PublishingWorkerDeps } from './context.js'

// The copies a destination publishes (plan 07 Task 6, Scelta 4), read when it is prepared and
// when it is published: each one ready with its public address, or why not yet.

export type DestinationCopies =
  | {
      status: 'ready'
      files: PublishFiles
      /** the address given for the pictures (`IMAGE_HOSTS`); null: no picture */
      imageHost: ImageHost | null
      /** the pictures have a second address to try */
      otherHost: boolean
    }
  /** still being made, or asked for again now: the worker is woken by the caller */
  | { status: 'pending'; asked: number }
  | { status: 'failed' }
  /** PUBLIC_URL is not set: Meta reaches no file (review R9), a setting of the server to fix */
  | { status: 'no_public_host' }

/**
 * The address a copy is given at: a picture through Cloudflare first, with Funnel as its other
 * one; a video always on Funnel, which has no limit of size and none of Cloudflare's terms on
 * video (ADR 029).
 */
export function hostFor(
  hosts: { publicUrl: URL; imagesUrl: URL | null },
  mime: string,
  onOther: boolean,
): URL {
  return mime === 'video/mp4' || onOther ? hosts.publicUrl : (hosts.imagesUrl ?? hosts.publicUrl)
}

export async function destinationCopies(
  tx: Tx,
  deps: Pick<
    PublishingWorkerDeps,
    'platformRules' | 'publicUrl' | 'imagesUrl' | 'ids' | 'newPublicToken' | 'storage'
  >,
  post: PostRecord,
  report: RuleReport,
  accountId: string,
  /** Meta could not reach the pictures at their first address: the other one now */
  onOther = false,
): Promise<DestinationCopies> {
  const scope = { organizationId: post.organizationId, workspaceId: post.workspaceId }
  const destination = (
    await publishFilesOfPost(tx, deps, scope, toCheckInput(post, 'publish'), report)
  ).find((d) => d.accountId === accountId)
  if (!destination) return { status: 'failed' }
  const requests: CopyRequest[] = [
    ...destination.media,
    ...(destination.cover ? [destination.cover] : []),
  ]
  const states = await publishCopiesOf(tx, post.organizationId, requests)
  if (states.some((s) => s.state.status === 'failed')) return { status: 'failed' }
  const missing = states.filter((s) => s.state.status === 'missing').map((s) => s.request)
  if (missing.length > 0) {
    // a copy never asked for (a post scheduled before stage 7) or thrown away: asked now
    const asked = await requestPublishCopies(
      tx,
      { ids: deps.ids, newPublicToken: deps.newPublicToken },
      scope,
      missing,
    )
    // none could be asked (the copy of a file never processed): it will not come
    return asked === 0 ? { status: 'failed' } : { status: 'pending', asked }
  }
  if (states.some((s) => s.state.status === 'pending')) return { status: 'pending', asked: 0 }
  // without the public host Meta reaches no file: the destination says so, never waits silently
  if (deps.publicUrl === null) return { status: 'no_public_host' }
  const hosts = { publicUrl: deps.publicUrl, imagesUrl: deps.imagesUrl }
  const urls = states.map(({ state }) => {
    if (state.status !== 'ready' || state.copy.publicToken === null)
      throw new Error('copy not ready')
    const { mime, publicToken, storageKey } = state.copy
    return {
      kind: mime === 'video/mp4' ? ('video' as const) : ('image' as const),
      url: publicFileUrl(hostFor(hosts, mime, onOther), publicToken, mime),
      storageKey,
    }
  })
  const items = urls
    .slice(0, destination.media.length)
    .map(({ kind, url, storageKey }): PublishFile =>
      // a video's bytes for a platform that takes them (ADR 030), read only when it asks
      kind === 'image' ? { kind, url } : { kind, url, open: () => deps.storage.get(storageKey) },
    )
  const cover = destination.cover ? urls[destination.media.length] : undefined
  const pictures = urls.some((u) => u.kind === 'image')
  return {
    status: 'ready',
    files: {
      items,
      cover: cover
        ? { url: cover.url, read: () => readCover(deps.storage, cover.storageKey) }
        : null,
    },
    imageHost: !pictures ? null : deps.imagesUrl === null || onOther ? 'media' : 'pages',
    otherHost: pictures && deps.imagesUrl !== null,
  }
}

/** A cover is a small image: a bigger object is not one of ours, and is not sent. */
const COVER_MAX_BYTES = 10 * 1024 * 1024

export async function readCover(
  storage: Pick<Storage, 'get'>,
  key: string,
): Promise<CoverImage | null> {
  const object = await storage.get(key)
  if (object === null) return null
  const parts: Uint8Array[] = []
  let size = 0
  // leaving the loop early closes the stream, as the port asks
  for await (const part of object.body) {
    size += part.byteLength
    if (size > COVER_MAX_BYTES) return null
    parts.push(part)
  }
  return { bytes: Buffer.concat(parts), contentType: object.contentType }
}

/**
 * The cover of a destination already out, for a publisher that sends it after the post (the
 * verification of Facebook's reels, review R5): the copy the publish step used, looked up in a
 * transaction of its own and read from the storage after it, only when the publisher asks.
 * Read only: a copy missing now is not asked for again. null: no cover, or its copy is gone.
 */
export async function publishedCover(
  deps: PublishingWorkerDeps,
  target: Pick<PublishingTargetRecord, 'organizationId' | 'workspaceId' | 'postId' | 'accountId'>,
): Promise<CoverImage | null> {
  const scope = { organizationId: target.organizationId, workspaceId: target.workspaceId }
  const key = await deps.uow.run(
    { organizationId: target.organizationId, userId: null },
    async (tx) => {
      const post = await tx.posts.find(scope, target.postId)
      const actor = post ? await publisherOf(tx, post) : null
      if (!post || !actor) return null
      const input = toCheckInput(post, 'publish')
      const report = await checkPostInTx(tx, deps, actor, input)
      const cover = (await publishFilesOfPost(tx, deps, scope, input, report)).find(
        (d) => d.accountId === target.accountId,
      )?.cover
      if (!cover) return null
      const [copy] = await publishCopiesOf(tx, target.organizationId, [cover])
      return copy?.state.status === 'ready' ? copy.state.copy.storageKey : null
    },
  )
  return key === null ? null : readCover(deps.storage, key)
}
