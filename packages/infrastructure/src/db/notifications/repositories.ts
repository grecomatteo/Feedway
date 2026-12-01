import type {
  CentreNotification,
  ClaimedDelivery,
  DeliveryRef,
  NotificationFilter,
  IdGenerator,
  NotificationPrefsRepository,
  NotificationsRepository,
  TelegramLinksRepository,
} from '@app/application'
import {
  CHANNELS,
  DEFAULT_NOTIFICATION_SETTINGS,
  type Channel,
  type Level,
  type OutboxEventType,
  type OutboxPayload,
  type DigestChannel,
  type Weekday,
} from '@app/domain'
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { DbExecutor } from '../client.js'
import type { TxContext } from '../tx-context.js'
import {
  notificationDeliveries,
  notificationPrefs,
  notificationSettings,
  notifications,
  telegramLinks,
} from './schema.js'

function assertSystem(ctx: TxContext, what: string): void {
  if (ctx.kind !== 'system') throw new Error(`${what} only in the system scope`)
}

type DeliveryRow = {
  id: string
  organization_id: string | null
  user_id: string
  channel: string
  status: string
  attempts: number
  next_attempt_at: Date | string | null
}

const toDate = (v: Date | string) => (v instanceof Date ? v : new Date(v))

const refOf = (r: DeliveryRow): DeliveryRef => ({
  id: r.id,
  organizationId: r.organization_id,
  userId: r.user_id,
  // the check constraints hold the lists
  channel: r.channel as Channel,
  status: r.status as DeliveryRef['status'],
  attempts: r.attempts,
  nextAttemptAt: r.next_attempt_at === null ? null : toDate(r.next_attempt_at),
})

function assertPerson(ctx: TxContext, what: string): void {
  // P6: the centre reads in the person's own scope, never inside an agency's
  if (ctx.kind !== 'user') throw new Error(`${what} only in the person's own scope`)
}

/** The rows the centre may show: the agencies asked for, the platform's when asked (P6). */
function centreWhere(userId: string, f: NotificationFilter): SQL {
  const places: SQL[] = []
  const orgs =
    f.organizationId != null
      ? f.organizationIds.filter((id) => id === f.organizationId)
      : f.organizationIds
  if (orgs.length > 0) places.push(inArray(notifications.organizationId, [...orgs]))
  if (f.platform && f.organizationId == null) places.push(isNull(notifications.organizationId))
  const conditions: (SQL | undefined)[] = [
    eq(notifications.userId, userId),
    places.length > 0 ? or(...places) : sql`false`,
    f.workspaceId != null ? eq(notifications.workspaceId, f.workspaceId) : undefined,
    f.level != null ? eq(notifications.level, f.level) : undefined,
    f.kind != null ? eq(notifications.kind, f.kind) : undefined,
    f.unreadOnly ? isNull(notifications.readAt) : undefined,
  ]
  return and(...conditions) ?? sql`true`
}

type NotificationRow = typeof notifications.$inferSelect

async function withDeliveries(
  db: DbExecutor,
  rows: readonly NotificationRow[],
): Promise<CentreNotification[]> {
  if (rows.length === 0) return []
  const deliveries = await db
    .select({
      notificationId: notificationDeliveries.notificationId,
      channel: notificationDeliveries.channel,
      status: notificationDeliveries.status,
      error: notificationDeliveries.error,
      sentAt: notificationDeliveries.sentAt,
    })
    .from(notificationDeliveries)
    .where(
      inArray(
        notificationDeliveries.notificationId,
        rows.map((r) => r.id),
      ),
    )
  const order = (c: string) => CHANNELS.indexOf(c as Channel)
  return rows.map((r) => ({
    id: r.id,
    organizationId: r.organizationId,
    eventId: r.eventId,
    // the check constraints hold the lists
    kind: r.kind as OutboxEventType,
    level: r.level as Level,
    workspaceId: r.workspaceId,
    payload: r.payload as OutboxPayload,
    readAt: r.readAt,
    createdAt: r.createdAt,
    deliveries: deliveries
      .filter((d) => d.notificationId === r.id)
      .sort((a, b) => order(a.channel) - order(b.channel))
      .map((d) => ({
        channel: d.channel as Channel,
        status: d.status as DeliveryRef['status'],
        error: d.error,
        sentAt: d.sentAt,
      })),
  }))
}

export function drizzleNotifications(
  db: DbExecutor,
  ids: IdGenerator,
  ctx: TxContext,
): NotificationsRepository {
  return {
    async create({ deliveries, ...n }) {
      const [row] = await db
        .insert(notifications)
        .values({ id: ids.newId(), ...n })
        .onConflictDoNothing({ target: [notifications.userId, notifications.eventId] })
        .returning({ id: notifications.id })
      if (!row) return null
      if (deliveries.length === 0) return []
      const written = await db
        .insert(notificationDeliveries)
        .values(
          deliveries.map((d) => ({
            id: ids.newId(),
            organizationId: n.organizationId,
            userId: n.userId,
            notificationId: row.id,
            kind: n.kind,
            channel: d.channel,
            status: d.status,
            nextAttemptAt: d.nextAttemptAt,
            error: d.error,
            sentAt: d.status === 'sent' ? sql`now()` : null,
          })),
        )
        .returning()
      return written.map((d) => ({
        id: d.id,
        organizationId: d.organizationId,
        userId: d.userId,
        channel: d.channel as Channel,
        status: d.status as DeliveryRef['status'],
        attempts: d.attempts,
        nextAttemptAt: d.nextAttemptAt,
      }))
    },

    async listDue(now, limit, only = 'all') {
      assertSystem(ctx, 'the deliveries due are read')
      const platform = only === 'platform' ? sql`and organization_id is null` : sql``
      const { rows } = await db.execute<DeliveryRow>(sql`
        select id, organization_id, user_id, channel, status, attempts, next_attempt_at
          from notification_deliveries
         where status = 'pending' and next_attempt_at <= ${now} ${platform}
         order by next_attempt_at, id
         limit ${limit}`)
      return rows.map(refOf)
    },

    async releaseExpiredClaims(now, { maxAttempts, gaveUp }, only = 'all') {
      assertSystem(ctx, 'the claims are released')
      const platform = only === 'platform' ? sql`and organization_id is null` : sql``
      // a group that keeps making its process fall stops at the attempts of a failure
      const { rows } = await db.execute<DeliveryRow>(sql`
        update notification_deliveries
           set status = case when attempts + 1 >= ${maxAttempts}::int then 'failed' else 'pending' end,
               error = case when attempts + 1 >= ${maxAttempts}::int then ${gaveUp}::text else error end,
               next_attempt_at = case when attempts + 1 >= ${maxAttempts}::int then null
                                      else ${now}::timestamptz end,
               claimed_until = null, attempts = attempts + 1, updated_at = now()
         where status = 'sending' and claimed_until < ${now} ${platform}
        returning id, organization_id, user_id, channel, status, attempts, next_attempt_at`)
      return rows.filter((r) => r.status === 'pending').map(refOf)
    },

    async claimGroup({ deliveryId, userId, organizationId, now, claimedUntil }) {
      // one claim at a time per person and agency: the jobs of one group come due together, and
      // two workers that each locked their own row would split it in two messages (P1)
      await db.execute(sql`
        select pg_advisory_xact_lock(
          hashtextextended('notify:' || ${userId}::text || ':' ||
                           coalesce(${organizationId}::text, 'platform'), 0))`)
      // pg-boss starts a job by the database's clock: a worker a little behind it is not early
      const due = sql`greatest(${now}::timestamptz, now())`
      // the job's own row first: if another job of the group holds it, or took it, nothing to do
      const { rows: own } = await db.execute<{
        channel: string
        kind: string
      }>(sql`
        select channel, kind from notification_deliveries
         where id = ${deliveryId} and user_id = ${userId}
           and organization_id is not distinct from ${organizationId}::uuid
           and status = 'pending' and next_attempt_at <= ${due}
           for update skip locked`)
      const [first] = own
      if (!first) return []
      // the group (P1): the same person, agency, channel and kind; a row waiting for its retry
      // is not pulled forward, a first send joins
      const { rows } = await db.execute<{
        id: string
        notification_id: string
        kind: string
        channel: string
        attempts: number
        event_id: string
        workspace_id: string | null
        payload: OutboxPayload
        created_at: Date | string
      }>(sql`
        with taken as (
          select d.id from notification_deliveries d
           where d.user_id = ${userId}
             and d.organization_id is not distinct from ${organizationId}::uuid
             and d.channel = ${first.channel} and d.kind = ${first.kind}
             and d.status = 'pending'
             and (d.id = ${deliveryId} or d.attempts = 0 or d.next_attempt_at <= ${due})
           order by d.created_at, d.id
           for update skip locked
        )
        update notification_deliveries d
           set status = 'sending', claimed_until = ${claimedUntil}, updated_at = now()
          from taken, notifications n
         where d.id = taken.id and n.id = d.notification_id
        returning d.id, d.notification_id, d.kind, d.channel, d.attempts, n.event_id,
                  n.workspace_id, n.payload, n.created_at`)
      return rows
        .map((r): ClaimedDelivery => ({
          id: r.id,
          notificationId: r.notification_id,
          kind: r.kind as OutboxEventType,
          channel: r.channel as Channel,
          attempts: r.attempts,
          eventId: r.event_id,
          workspaceId: r.workspace_id,
          payload: r.payload,
          createdAt: toDate(r.created_at),
        }))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    },

    async finishClaim(deliveryIds, claimedUntil, outcome) {
      if (deliveryIds.length === 0) return 0
      const set =
        outcome.status === 'sent'
          ? { status: 'sent', sentAt: sql`now()`, error: null, nextAttemptAt: null }
          : outcome.status === 'pending'
            ? {
                status: 'pending',
                attempts: sql`${notificationDeliveries.attempts} + 1`,
                nextAttemptAt: outcome.nextAttemptAt,
                error: outcome.error,
              }
            : { status: outcome.status, error: outcome.error, nextAttemptAt: null }
      const rows = await db
        .update(notificationDeliveries)
        .set({ ...set, claimedUntil: null })
        .where(
          and(
            inArray(notificationDeliveries.id, [...deliveryIds]),
            eq(notificationDeliveries.status, 'sending'),
            eq(notificationDeliveries.claimedUntil, claimedUntil),
          ),
        )
        .returning({ id: notificationDeliveries.id })
      return rows.length
    },

    async purgeOld(organizationId, cut, limit) {
      if (organizationId === null) assertSystem(ctx, "the platform's notifications are purged")
      const ofPlace = (column: AnyPgColumn) =>
        organizationId === null ? isNull(column) : eq(column, organizationId)
      const deliveries = await db
        .delete(notificationDeliveries)
        .where(
          inArray(
            notificationDeliveries.id,
            db
              .select({ id: notificationDeliveries.id })
              .from(notificationDeliveries)
              .where(
                and(
                  ofPlace(notificationDeliveries.organizationId),
                  inArray(notificationDeliveries.status, ['sent', 'failed', 'skipped']),
                  lt(notificationDeliveries.createdAt, cut.deliveriesBefore),
                ),
              )
              .limit(limit),
          ),
        )
        .returning({ id: notificationDeliveries.id })
      // their deliveries go with them (on delete cascade)
      const gone = await db
        .delete(notifications)
        .where(
          inArray(
            notifications.id,
            db
              .select({ id: notifications.id })
              .from(notifications)
              .where(
                and(
                  ofPlace(notifications.organizationId),
                  or(
                    lt(notifications.readAt, cut.readBefore),
                    lt(notifications.createdAt, cut.allBefore),
                  ),
                ),
              )
              .limit(limit),
          ),
        )
        .returning({ id: notifications.id })
      return { notifications: gone.length, deliveries: deliveries.length }
    },

    async listForUser(userId, filter, { after, limit }) {
      assertPerson(ctx, 'the notification centre is read')
      // `created_at` is stored to the millisecond, the cursor's precision (D-130 R6): the rows
      // tied with a page's last one are never skipped, and the order is the index's
      const at = sql`${after?.createdAt.toISOString() ?? null}::timestamptz`
      const cursor = after
        ? and(
            lte(notifications.createdAt, at),
            sql`(${notifications.createdAt}, ${notifications.id}) < (${at}, ${after.id}::uuid)`,
          )
        : undefined
      const rows = await db
        .select()
        .from(notifications)
        .where(and(centreWhere(userId, filter), cursor))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(limit)
      return withDeliveries(db, rows)
    },

    async findForUser(userId, id) {
      assertPerson(ctx, 'a notification of the centre is read')
      const rows = await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.id, id)))
      const [found] = await withDeliveries(db, rows)
      return found ?? null
    },

    async countUnread(userId, filter) {
      assertPerson(ctx, 'the bell is counted')
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(centreWhere(userId, { ...filter, unreadOnly: true }))
      return row?.n ?? 0
    },

    async markRead(userId, filter, ids, at) {
      assertPerson(ctx, 'notifications are marked as read')
      if (ids !== 'all' && ids.length === 0) return 0
      const rows = await db
        .update(notifications)
        .set({ readAt: at })
        .where(
          and(
            centreWhere(userId, { ...filter, unreadOnly: true }),
            ids === 'all' ? undefined : inArray(notifications.id, [...ids]),
          ),
        )
        .returning({ id: notifications.id })
      return rows.length
    },

    async deleteAllForUser(userId) {
      // the deliveries go with their notification (on delete cascade)
      const rows = await db
        .delete(notifications)
        .where(eq(notifications.userId, userId))
        .returning({ id: notifications.id })
      return rows.length
    },
  }
}

export function drizzleNotificationPrefs(
  db: DbExecutor,
  ctx: TxContext,
): NotificationPrefsRepository {
  return {
    async getSettings(userId) {
      const [row] = await db
        .select()
        .from(notificationSettings)
        .where(eq(notificationSettings.userId, userId))
      if (!row) return DEFAULT_NOTIFICATION_SETTINGS
      return {
        // the check constraints hold the lists
        minLevel: row.minLevel as Level,
        quietHours:
          row.quietStart !== null && row.quietEnd !== null
            ? { start: row.quietStart, end: row.quietEnd }
            : null,
        digest: {
          enabled: row.digestEnabled,
          time: row.digestTime,
          days: row.digestDays as Weekday[],
          channels: row.digestChannels as DigestChannel[],
        },
        everythingEverywhere: row.everythingEverywhere,
      }
    },

    async saveSettings(userId, s) {
      const values = {
        minLevel: s.minLevel,
        quietStart: s.quietHours?.start ?? null,
        quietEnd: s.quietHours?.end ?? null,
        digestEnabled: s.digest.enabled,
        digestTime: s.digest.time,
        digestDays: [...s.digest.days],
        digestChannels: [...s.digest.channels],
        everythingEverywhere: s.everythingEverywhere,
      }
      await db
        .insert(notificationSettings)
        .values({ userId, ...values })
        .onConflictDoUpdate({ target: notificationSettings.userId, set: values })
    },

    async listPrefs(userId) {
      const rows = await db
        .select()
        .from(notificationPrefs)
        .where(eq(notificationPrefs.userId, userId))
      return new Map(
        rows.map((r) => [r.kind as OutboxEventType, { channels: r.channels as Channel[] }]),
      )
    },

    async setPref(userId, kind, pref) {
      if (pref === null) {
        await db
          .delete(notificationPrefs)
          .where(and(eq(notificationPrefs.userId, userId), eq(notificationPrefs.kind, kind)))
        return
      }
      const channels = [...pref.channels]
      await db
        .insert(notificationPrefs)
        .values({ userId, kind, channels })
        .onConflictDoUpdate({
          target: [notificationPrefs.userId, notificationPrefs.kind],
          set: { channels },
        })
    },

    async deleteAllForUser(userId) {
      await db.delete(notificationPrefs).where(eq(notificationPrefs.userId, userId))
      await db.delete(notificationSettings).where(eq(notificationSettings.userId, userId))
    },

    async listDigestSchedules(userIds) {
      assertSystem(ctx, 'listDigestSchedules')
      if (userIds.length === 0) return new Map()
      const rows = await db
        .select({
          userId: notificationSettings.userId,
          enabled: notificationSettings.digestEnabled,
          time: notificationSettings.digestTime,
          days: notificationSettings.digestDays,
          channels: notificationSettings.digestChannels,
        })
        .from(notificationSettings)
        .where(inArray(notificationSettings.userId, [...userIds]))
      return new Map(
        // the check constraints hold the days and the channels
        rows.map((r) => [
          r.userId,
          {
            enabled: r.enabled,
            time: r.time,
            days: r.days as Weekday[],
            channels: r.channels as DigestChannel[],
          },
        ]),
      )
    },
  }
}

/** The bot of a link: an agency's own, or the platform's (organization null). */
const ofBot = (organizationId: string | null) =>
  organizationId === null
    ? isNull(telegramLinks.organizationId)
    : eq(telegramLinks.organizationId, organizationId)

export function drizzleTelegramLinks(
  db: DbExecutor,
  ids: IdGenerator,
  ctx: TxContext,
): TelegramLinksRepository {
  return {
    async listForUser(userId) {
      const rows = await db
        .select({
          organizationId: telegramLinks.organizationId,
          userId: telegramLinks.userId,
          chatId: telegramLinks.chatId,
          linkedAt: telegramLinks.linkedAt,
          linkCodeExpiresAt: telegramLinks.linkCodeExpiresAt,
        })
        .from(telegramLinks)
        .where(eq(telegramLinks.userId, userId))
      return rows.map((r) => ({ ...r, chatId: r.chatId === null ? null : Number(r.chatId) }))
    },

    async startLink({ organizationId, userId, codeHash, expiresAt }) {
      await db
        .insert(telegramLinks)
        .values({
          id: ids.newId(),
          organizationId,
          userId,
          linkCodeHash: codeHash,
          linkCodeExpiresAt: expiresAt,
        })
        .onConflictDoUpdate({
          target: [telegramLinks.organizationId, telegramLinks.userId],
          set: { linkCodeHash: codeHash, linkCodeExpiresAt: expiresAt, updatedAt: sql`now()` },
        })
    },

    async completeByCode({ organizationId, codeHash, chatId, now }) {
      assertSystem(ctx, 'completeByCode')
      const [found] = await db
        .select({ id: telegramLinks.id, userId: telegramLinks.userId })
        .from(telegramLinks)
        .where(
          and(
            ofBot(organizationId),
            eq(telegramLinks.linkCodeHash, codeHash),
            gt(telegramLinks.linkCodeExpiresAt, now),
          ),
        )
        .for('update')
      if (!found) return null
      const chat = BigInt(chatId)
      // one person per chat and bot: whoever had this chat before is unlinked
      await db
        .delete(telegramLinks)
        .where(
          and(
            ofBot(organizationId),
            eq(telegramLinks.chatId, chat),
            ne(telegramLinks.id, found.id),
          ),
        )
      await db
        .update(telegramLinks)
        .set({
          chatId: chat,
          linkedAt: now,
          linkCodeHash: null,
          linkCodeExpiresAt: null,
          updatedAt: sql`now()`,
        })
        .where(eq(telegramLinks.id, found.id))
      return { userId: found.userId }
    },

    async findByChat(organizationId, chatId) {
      assertSystem(ctx, 'findByChat')
      const [row] = await db
        .select({ userId: telegramLinks.userId })
        .from(telegramLinks)
        .where(and(ofBot(organizationId), eq(telegramLinks.chatId, BigInt(chatId))))
      return row ?? null
    },

    async findLinked(organizationId, userId) {
      const [row] = await db
        .select({ chatId: telegramLinks.chatId })
        .from(telegramLinks)
        .where(
          and(
            ofBot(organizationId),
            eq(telegramLinks.userId, userId),
            isNotNull(telegramLinks.chatId),
          ),
        )
      return row?.chatId == null ? null : { chatId: Number(row.chatId) }
    },

    async deleteFor(organizationId, userId) {
      const rows = await db
        .delete(telegramLinks)
        .where(and(ofBot(organizationId), eq(telegramLinks.userId, userId)))
        .returning({ id: telegramLinks.id })
      return rows.length > 0
    },

    async deleteByChat(organizationId, chatId) {
      assertSystem(ctx, 'deleteByChat')
      const rows = await db
        .delete(telegramLinks)
        .where(and(ofBot(organizationId), eq(telegramLinks.chatId, BigInt(chatId))))
        .returning({ id: telegramLinks.id })
      return rows.length
    },

    async deleteForBot(organizationId, options) {
      assertSystem(ctx, 'deleteForBot')
      const rows = await db
        .delete(telegramLinks)
        .where(
          options?.linkedOnly === true
            ? and(ofBot(organizationId), isNotNull(telegramLinks.chatId))
            : ofBot(organizationId),
        )
        .returning({ id: telegramLinks.id })
      return rows.length
    },

    async deleteOrphans({ agencyBots, platformBot }) {
      assertSystem(ctx, 'deleteOrphans')
      const ofAgencyGone =
        agencyBots.length === 0
          ? isNotNull(telegramLinks.organizationId)
          : and(
              isNotNull(telegramLinks.organizationId),
              notInArray(telegramLinks.organizationId, [...agencyBots]),
            )
      const rows = await db
        .delete(telegramLinks)
        .where(platformBot ? ofAgencyGone : or(ofAgencyGone, isNull(telegramLinks.organizationId)))
        .returning({ id: telegramLinks.id })
      return rows.length
    },

    async deleteAllForUser(userId) {
      const rows = await db
        .delete(telegramLinks)
        .where(eq(telegramLinks.userId, userId))
        .returning({ id: telegramLinks.id })
      return rows.length
    },
  }
}
