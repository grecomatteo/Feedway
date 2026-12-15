// The night's general clean-up (`maintenance.cleanup`, plan 11 Task 3, P5): how long each kind
// of row or file is kept, and which stored files may be told apart as left behind by a crash.

const HOUR_MS = 3600_000
const DAY_MS = 24 * HOUR_MS

/**
 * Days a client's link stays in the list after it expired or was revoked (prova 0.20.0, punto
 * 14; Matteo: «spariscono prima»): the panel writes it under «Non più attivi». Nothing else reads
 * the row afterwards, and the activity log keeps its own month.
 */
export const ENDED_SHARE_LINK_DAYS = 30

export const MAINTENANCE_KEEP = {
  /** a notification read this long ago goes */
  notificationsReadMs: 90 * DAY_MS,
  /** any notification, read or not, goes after this */
  notificationsAllMs: 180 * DAY_MS,
  /** a delivery sent, failed or skipped */
  deliveriesMs: 30 * DAY_MS,
  /** an outbox event already dispatched */
  outboxMs: 30 * DAY_MS,
  /**
   * an outbox event with a dedupe key: the key is what stops a reminder from being written again
   * (`meta.reminder`, `account.unhealthy`), so it stays a year
   */
  outboxKeyedMs: 365 * DAY_MS,
  /** a client's link expired or revoked */
  shareLinksMs: ENDED_SHARE_LINK_DAYS * DAY_MS,
  /** the rows of an import in bulk that ended; its summary stays */
  bulkImportRowsMs: 30 * DAY_MS,
  /** an upload link past its expiry */
  uploadLinksMs: 7 * DAY_MS,
  /** the activity log (Matteo, 1/12: «solo per un mese»), then the entries go */
  auditMs: 31 * DAY_MS,
  /** a stored file without its row: younger, it may be an upload still under way */
  orphanFilesMs: 24 * HOUR_MS,
} as const

export interface MaintenanceCutoffs {
  notificationsReadBefore: Date
  notificationsAllBefore: Date
  deliveriesBefore: Date
  outboxBefore: Date
  outboxKeyedBefore: Date
  shareLinksBefore: Date
  bulkImportRowsBefore: Date
  uploadLinksBefore: Date
  auditBefore: Date
  orphanFilesBefore: Date
}

export function maintenanceCutoffs(now: Date): MaintenanceCutoffs {
  const before = (ms: number) => new Date(now.getTime() - ms)
  return {
    notificationsReadBefore: before(MAINTENANCE_KEEP.notificationsReadMs),
    notificationsAllBefore: before(MAINTENANCE_KEEP.notificationsAllMs),
    deliveriesBefore: before(MAINTENANCE_KEEP.deliveriesMs),
    outboxBefore: before(MAINTENANCE_KEEP.outboxMs),
    outboxKeyedBefore: before(MAINTENANCE_KEEP.outboxKeyedMs),
    shareLinksBefore: before(MAINTENANCE_KEEP.shareLinksMs),
    bulkImportRowsBefore: before(MAINTENANCE_KEEP.bulkImportRowsMs),
    uploadLinksBefore: before(MAINTENANCE_KEEP.uploadLinksMs),
    auditBefore: before(MAINTENANCE_KEEP.auditMs),
    orphanFilesBefore: before(MAINTENANCE_KEEP.orphanFilesMs),
  }
}

/**
 * Entries of the activity log the code reads back long after they are written: the notice of an
 * anonymization (its date, 30 days later) and its skip. They stay 25 months, then go too. The
 * database function `audit_purge` holds the same list and times (migration 0043): change both.
 */
export const AUDIT_ACTIONS_KEPT = [
  'user.anonymization_scheduled',
  'user.anonymization_skipped',
] as const

/** The rows of each kind one night removes at most, per agency; the rest goes the next night. */
export const MAINTENANCE_BATCH = 5000

/**
 * A stored file under one of the closed list of folders whose row says whether it is still
 * used. Any other key (the staging folders, the exports, a client's logo…) is never touched:
 * those have their own clean-up or no row to ask.
 */
export type OrphanCandidate =
  | { kind: 'media'; organizationId: string; mediaId: string }
  | { kind: 'account_avatar'; organizationId: string; accountId: string }
  | { kind: 'logo'; organizationId: string }
  | { kind: 'insights_thumbnail'; organizationId: string; accountId: string }
  | { kind: 'user_avatar'; userId: string }

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const FILE = '[^/]+'
const MEDIA = new RegExp(`^org/(${ID})/media/(${ID})/${FILE}$`)
const ACCOUNT_AVATAR = new RegExp(`^org/(${ID})/accounts/(${ID})/avatar/${FILE}$`)
const INSIGHTS_THUMBNAIL = new RegExp(`^org/(${ID})/insights/(${ID})/${FILE}$`)
const LOGO = new RegExp(`^org/(${ID})/logo/${FILE}$`)
const USER_AVATAR = new RegExp(`^users/(${ID})/avatar/${FILE}$`)

/** Which folder of the closed list a key is in; null: not in the list, never touched. */
export function orphanCandidate(key: string): OrphanCandidate | null {
  let m = MEDIA.exec(key)
  if (m) return { kind: 'media', organizationId: m[1] ?? '', mediaId: m[2] ?? '' }
  m = ACCOUNT_AVATAR.exec(key)
  if (m) return { kind: 'account_avatar', organizationId: m[1] ?? '', accountId: m[2] ?? '' }
  m = INSIGHTS_THUMBNAIL.exec(key)
  if (m) return { kind: 'insights_thumbnail', organizationId: m[1] ?? '', accountId: m[2] ?? '' }
  m = LOGO.exec(key)
  if (m) return { kind: 'logo', organizationId: m[1] ?? '' }
  m = USER_AVATAR.exec(key)
  if (m) return { kind: 'user_avatar', userId: m[1] ?? '' }
  return null
}

/**
 * The files a picture saved as `key` has: `<key>.webp`, `<key>-64.webp` and, for an agency's
 * logo, the copy for the emails `<key>.png`.
 */
export function pictureFiles(key: string): readonly string[] {
  return [`${key}.webp`, `${key}-64.webp`, `${key}.png`]
}
