import { insightsReadAllowed } from '@app/domain'
import { isUuid } from '../../identity/index.js'
import { PublishError, type StillThere } from '../../ports/platform-publisher.js'
import type { PublishingTargetRecord } from '../../ports/publishing.js'
import type { Tx } from '../../ports/tx.js'
import {
  moveTarget,
  openAccount,
  plusMinutes,
  removeTarget,
  type PublishingWorkerDeps,
} from './context.js'

// After the 30 minutes of the verification (§9.6; 0.21.3, observation 3): with every round of
// the statistics, whether the posts of the last days are still on their account. Missing in two
// rounds in a row, a post is `removed`. The account answers first: one that does not work says
// nothing of its posts.

/** How far back: a post taken off later stays «Pubblicato». */
const LOOK_BACK_DAYS = 30
/** Two looks closer than this are the same round (a job run twice). */
const ROUNDS_APART_MINUTES = 60

export type StillThereReport =
  { outcome: 'skipped' | 'waiting' | 'no_answer' } | { outcome: 'read'; removed: number }

/** What one look says of a post, on its destination locked. True: it was found taken off now. */
async function note(
  tx: Tx,
  target: PublishingTargetRecord,
  there: boolean,
  now: Date,
): Promise<boolean> {
  if (there) {
    // back on the account (an Instagram post archived for a while): out as before, no news
    if (target.status === 'removed')
      await moveTarget(tx, target, 'confirmed', {
        removedAt: null,
        verification: { outcome: 'confirmed', after: 'removed' },
      })
    else if (target.missingAt !== null)
      await tx.publishing.saveStep(target.organizationId, target.id, { missingAt: null })
    return false
  }
  if (target.status === 'removed') return false
  if (target.missingAt === null) {
    await tx.publishing.saveStep(target.organizationId, target.id, { missingAt: now })
    return false
  }
  if (target.missingAt > plusMinutes(now, -ROUNDS_APART_MINUTES)) return false
  await removeTarget(tx, target, now)
  return true
}

/** The round of one account. A failure of the platform is an outcome, never the job's error. */
export async function checkPostsStillThere(
  deps: Pick<
    PublishingWorkerDeps,
    'uow' | 'clock' | 'logger' | 'connectors' | 'connectionTokens' | 'publishers'
  >,
  input: { organizationId: string; accountId: string; signal?: AbortSignal },
): Promise<StillThereReport> {
  const { organizationId, accountId } = input
  if (!isUuid(organizationId)) throw new Error('posts look without organizationId')
  if (!isUuid(accountId)) throw new Error('posts look without accountId')
  const scope = { organizationId, userId: null }
  const now = deps.clock.now()
  const found = await deps.uow.run(scope, async (tx) => {
    // the publishing comes first, as for the statistics
    const usage = await tx.accounts.usageReadings(organizationId, accountId)
    if (!insightsReadAllowed(usage, now)) return 'waiting' as const
    const posts = await tx.publishing.outOnAccount(
      organizationId,
      accountId,
      plusMinutes(now, -LOOK_BACK_DAYS * 24 * 60),
    )
    if (posts.length === 0) return 'skipped' as const
    const opened = await openAccount(tx, deps, organizationId, accountId)
    return opened === null ? ('skipped' as const) : { posts, opened }
  })
  if (typeof found === 'string') return { outcome: found }
  const { posts, opened } = found
  let look: StillThere
  try {
    look = await opened.publisher.stillThere(
      opened,
      posts.map((p) => ({
        externalPostId: p.externalPostId,
        type: p.type,
        asVideo: p.asVideo,
        listedOnly: p.status === 'removed',
      })),
      input.signal ?? new AbortController().signal,
    )
  } catch (error) {
    if (!(error instanceof PublishError)) throw error
    const { load } = error
    if (load && (load.accountPercent !== null || load.appPercent !== null))
      await deps.uow.run(scope, (tx) =>
        tx.accounts.recordUsageReading(organizationId, accountId, { ...load, readAt: now }),
      )
    deps.logger.info({ organizationId, accountId, code: error.code }, 'posts not looked for')
    return { outcome: 'no_answer' }
  }
  const { load, usage } = look
  await deps.uow.run(scope, async (tx) => {
    await tx.connections.recordUsage(organizationId, opened.connectionId, usage)
    if (load.accountPercent !== null || load.appPercent !== null)
      await tx.accounts.recordUsageReading(organizationId, accountId, { ...load, readAt: now })
  })
  const there = new Set(look.there)
  const gone = new Set(look.gone)
  let removed = 0
  for (const post of posts) {
    const isThere = there.has(post.externalPostId)
    if (!isThere && !gone.has(post.externalPostId)) continue
    // out as Feedway already knows: nothing to write
    if (isThere && post.status !== 'removed' && !post.missing) continue
    const taken = await deps.uow.run(scope, async (tx) => {
      const target = await tx.publishing.lockTarget(organizationId, post.targetId)
      // moved while the platform was asked («Riprova», «Pubblica di nuovo»)
      if (target?.status !== post.status || target.externalPostId !== post.externalPostId)
        return false
      return note(tx, target, isThere, now)
    })
    if (taken) removed += 1
  }
  return { outcome: 'read', removed }
}
