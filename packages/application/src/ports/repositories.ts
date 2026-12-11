import type {
  AuthMethod,
  OrganizationLimits,
  OrgActor,
  OrgRole,
  Palette,
  TwoFactorPolicy,
  WorkspaceRole,
} from '@app/domain'

// Records carry only what the use cases read. Secrets (password hashes, session tokens,
// 2FA secrets) never leave the auth adapter.

export interface UserRecord {
  id: string
  email: string
  name: string
  nickname: string | null
  image: string | null
  avatarKey: string | null
  platformRole: 'admin' | null
  status: 'active' | 'disabled'
  twoFactorEnabled: boolean
  theme: 'light' | 'dark' | 'system'
  palette: Palette
  locale: string
  timezone: string | null
  lastOrganizationId: string | null
  lastLoginAt: Date | null
  disabledAt: Date | null
  /** Last reactivation by the platform: lock links issued before it no longer work. */
  reactivatedAt: Date | null
  /**
   * "Non sono stato io": set by the lock, kept through the reactivation and cleared only when the
   * person chooses a password with the recovery link and code. While set, no ordinary reset is
   * issued or accepted (the account may be active, with no password and no second factor).
   */
  securityLockedAt: Date | null
  anonymizedAt: Date | null
  createdAt: Date
}

/** What an agency's user list shows of a member; never credentials, only whether they exist. */
export interface UserSummary {
  id: string
  email: string
  name: string
  nickname: string | null
  avatarKey: string | null
  status: 'active' | 'disabled'
  disabledAt: Date | null
  anonymizedAt: Date | null
  lastLoginAt: Date | null
  twoFactorEnabled: boolean
  passkeys: number
}

/** A person who works for an agency, and the zones their digest is read in (Scelta 9). */
export interface MemberZones {
  userId: string
  /** `users.timezone`; null: not chosen */
  timeZone: string | null
  /** `settings.timezone` of each active agency, the oldest membership first; null: not set */
  agencyTimeZones: readonly (string | null)[]
}

export interface UsersRepository {
  findById(id: string): Promise<UserRecord | null>
  /**
   * The given users, in no particular order. The caller passes only ids it is allowed to see
   * (the members of its agency, read under row level security).
   */
  summaries(ids: readonly string[]): Promise<UserSummary[]>
  findByEmail(email: string): Promise<UserRecord | null>
  /** Locks the row until the transaction ends. */
  findByIdForUpdate(id: string): Promise<UserRecord | null>
  /** Whether the two users share an active membership in an active agency. */
  sharesOrganization(a: string, b: string): Promise<boolean>
  setLastLoginAt(id: string, at: Date): Promise<void>
  /** false: the account was already disabled. */
  disable(id: string, at: Date): Promise<boolean>
  /**
   * Platform reactivation, system scope only: active again, `reactivatedAt` set;
   * `securityLockedAt` stays until the recovery is complete. false: the account was not
   * disabled, or is anonymized.
   */
  enable(id: string, at: Date): Promise<boolean>
  /**
   * Records a "Non sono stato io" lock; false when one is already recorded and the account has
   * not been reactivated since.
   */
  markSecurityLocked(id: string, at: Date): Promise<boolean>
  platformAdminExists(): Promise<boolean>
  /** Clears a "Non sono stato io" mark the recovery already closed. System scope only. */
  clearSecurityLock(id: string): Promise<void>
  /** Platform administrators who can act: active, not anonymized. System scope only. */
  listActivePlatformAdmins(): Promise<UserRecord[]>
  /**
   * Every active person, not anonymized, with an active membership in an active agency, with
   * their zone and their agencies' (`report.daily`, plan 08 P7). System scope only.
   */
  listActiveMembersWithZones(): Promise<MemberZones[]>
  setPlatformAdmin(id: string): Promise<void>
  setNickname(id: string, nickname: string | null): Promise<void>
  /** Only the fields given change. The person's own scope. */
  updateProfile(id: string, fields: ProfileFields): Promise<void>
  /**
   * The photo (`users/<id>/avatar/<hash>`, and the panel URL Better Auth calls `image`), or
   * none. The person's own scope.
   */
  setAvatar(id: string, avatar: { key: string; image: string } | null): Promise<void>
  /**
   * Only the key of the photo, to serve it: the caller decides first whether the person asking
   * may see it (themselves, or a colleague of an active agency). Null for a disabled or
   * anonymized account.
   */
  avatarKeyOf(id: string): Promise<string | null>
  /**
   * The confirmed new address, already verified by its link. `taken`: another account has it now
   * (it was free when the change was asked); nothing changes then.
   */
  changeEmail(id: string, email: string): Promise<'changed' | 'taken'>
  /** The agency the panel opens next time. */
  setLastOrganization(id: string, organizationId: string): Promise<void>
  countPasskeys(id: string): Promise<number>
  /** The passkeys of the person and whether they have a password, in one read. */
  signInFactors(id: string): Promise<{ passkeys: number; hasPassword: boolean }>
  /**
   * "Elimina il mio account": name, email, nickname, photo and time zone go, the account is
   * disabled for good. Dates already set stay (a repeated run changes nothing). Own scope.
   */
  anonymize(id: string, change: { email: string; name: string; at: Date }): Promise<void>
  /** Disabled by the platform before `before`, not anonymized, oldest first. System scope only. */
  listDisabledBefore(before: Date): Promise<UserRecord[]>
  /**
   * The system scope only (plan 11 Task 3): the photos' keys these people still name, whatever
   * their status: a disabled person's photo is kept until the anonymization removes it.
   */
  storedAvatarKeysOf(ids: readonly string[]): Promise<string[]>
}

export interface ProfileFields {
  name?: string
  nickname?: string | null
  theme?: 'light' | 'dark' | 'system'
  palette?: Palette
  timezone?: string | null
}

/** An email change asked from the account page and waiting for the link to the new address. */
export interface PendingEmailChange {
  userId: string
  to: string
  expiresAt: Date
}

/**
 * Email changes waiting for confirmation (Task 25). One per person: a new request replaces the
 * old one, so only the latest link works. Kept where "Non sono stato io" revokes every pending
 * link of the person (`CredentialsRepository.revokePendingTokens`). The person's own scope.
 */
export interface EmailChangesRepository {
  replace(userId: string, change: { to: string; tokenHash: Buffer; expiresAt: Date }): Promise<void>
  /** The change a link names, if it is the person's latest and has not expired. */
  findByToken(userId: string, tokenHash: Buffer, now: Date): Promise<PendingEmailChange | null>
  /** The person's pending change, if any and not expired. */
  findForUser(userId: string, now: Date): Promise<PendingEmailChange | null>
  deleteForUser(userId: string): Promise<void>
}

/**
 * Credentials written outside Better Auth, system scope only (except `revokePendingTokens`):
 * the platform voids a password that may be in someone else's hands and hands out a reset link
 * (Task 16).
 */
export interface CredentialsRepository {
  /** Removes the password credential; false when the account had none. Passkeys stay. */
  removePassword(userId: string): Promise<boolean>
  /** Whether the account has a password; never the hash. Any scope. */
  hasPassword(userId: string): Promise<boolean>
  /** The person's passkeys: name, kind and date, never a key or a credential id. Own scope. */
  listPasskeys(
    userId: string,
  ): Promise<
    { name: string | null; deviceType: string; backedUp: boolean; createdAt: Date | null }[]
  >
  /**
   * The recovery link after a verified reactivation: a reset token in the format
   * `/reset-password` reads (ADR 012, V6), valid until `expiresAt`. Not limited to people of
   * one agency: only the platform issues it. Returns the token.
   */
  issueAccountRecovery(userId: string, expiresAt: Date): Promise<string>
  /**
   * After a "Non sono stato io" lock: removes every passkey, the authenticator app and its
   * recovery codes, which the intruder may have added. Returns how many of each.
   */
  removeSecondFactors(userId: string): Promise<{ passkeys: number; totp: number }>
  /**
   * "Non sono stato io": deletes every pending link or challenge of the person that Better Auth
   * keeps in `verifications` (password reset, second factor waiting after the password, passkey
   * challenges). Also in the person's own scope. Returns how many were deleted.
   */
  revokePendingTokens(userId: string): Promise<number>
  /** Pending links and challenges past their time, of everyone. System scope only. */
  deleteExpiredVerifications(now: Date): Promise<number>
}

export interface SessionRecord {
  id: string
  userId: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
  ipAddress: string | null
  userAgent: string | null
  authMethod: AuthMethod
  reauthenticatedAt: Date | null
}

/** Only the columns we own; Better Auth creates and deletes sessions. */
export interface SessionsRepository {
  findForUser(userId: string): Promise<SessionRecord[]>
  /** False when the session is gone. */
  setReauthenticated(userId: string, sessionId: string, at: Date): Promise<boolean>
  setAuthMethod(userId: string, sessionId: string, method: AuthMethod): Promise<void>
  /** False when the session is gone or belongs to someone else. */
  delete(userId: string, sessionId: string): Promise<boolean>
  /** Signs the person out everywhere; returns how many sessions were closed. */
  deleteAllForUser(userId: string): Promise<number>
  /** Sessions of everyone that expired before `before`. System scope only. */
  deleteExpiredBefore(before: Date): Promise<number>
}

/** Devices a person signed in from, by keyed hash of the `__Host-device` cookie id. */
export interface KnownDevicesRepository {
  count(userId: string): Promise<number>
  /**
   * Records the device or refreshes `last_seen_at`; true when it was not known. A row under one
   * of `olderHashes` (the same device before a key rotation, D-35) moves to `deviceHash` and
   * counts as known.
   */
  touch(
    userId: string,
    deviceHash: Buffer,
    at: Date,
    olderHashes?: readonly Buffer[],
  ): Promise<boolean>
  /** Forgets every device of the person; returns how many. */
  deleteAllForUser(userId: string): Promise<number>
  /** When each device was first and last seen; never the hash. The person's own scope. */
  list(userId: string): Promise<{ firstSeenAt: Date; lastSeenAt: Date }[]>
  /** Devices of everyone last seen before `before`. System scope only. */
  deleteUnusedBefore(before: Date): Promise<number>
}

export type DataExportStatus = 'pending' | 'running' | 'ready' | 'failed' | 'expired'

export interface DataExportRecord {
  id: string
  userId: string
  status: DataExportStatus
  /** `users/<id>/exports/<exportId>.zip` once ready. */
  storageKey: string | null
  expiresAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** "Scarica i miei dati" (Task 27). The person's own scope. */
export interface DataExportsRepository {
  /** `createdAt` from the clock: the daily limit counts with the same clock. */
  create(entry: { id: string; userId: string; createdAt: Date }): Promise<void>
  /** The one being prepared (`pending` or `running`) and changed since `staleBefore`, if any. */
  findActive(userId: string, staleBefore: Date): Promise<DataExportRecord | null>
  /**
   * Marks it `running` for one job: only from `pending`, or from a `running` left unchanged
   * since `staleBefore` (its worker stopped). False when another run has it or it is done.
   */
  claim(userId: string, id: string, staleBefore: Date, at: Date): Promise<boolean>
  /** Requests made since `since`, whatever their status. */
  countSince(userId: string, since: Date): Promise<number>
  find(userId: string, id: string): Promise<DataExportRecord | null>
  /** Newest first. */
  listRecent(userId: string, limit: number): Promise<DataExportRecord[]>
  /** Ready files of everyone whose time ran out before `now`. System scope only. */
  listExpiredReady(now: Date): Promise<DataExportRecord[]>
  /** Pending or running untouched since `before` become failed. System scope only. */
  failStuck(before: Date, at: Date): Promise<number>
  /** Forgets every request of the person; their files go with the storage folder. */
  deleteAllForUser(userId: string): Promise<number>
  /** False when there is no such export of the person. */
  update(
    userId: string,
    id: string,
    change: { status: DataExportStatus; storageKey?: string; expiresAt?: Date; at: Date },
  ): Promise<boolean>
}

export interface OrganizationRecord {
  id: string
  name: string
  slug: string
  status: 'active' | 'suspended'
  limits: Record<string, unknown>
  settings: Record<string, unknown>
  suspendedAt: Date | null
  createdAt: Date
}

export interface OrganizationsRepository {
  findById(id: string): Promise<OrganizationRecord | null>
  /** Same, and locks the row until the transaction ends. */
  findByIdForUpdate(id: string): Promise<OrganizationRecord | null>
  /** System scope only (row level security). */
  create(input: { id: string; name: string; slug: string }): Promise<void>
  slugExists(slug: string): Promise<boolean>
  /** System scope only: every agency would look missing elsewhere. */
  findBySlug(slug: string): Promise<OrganizationRecord | null>
  /** System scope only. Every agency, by name. */
  listAll(): Promise<OrganizationRecord[]>
  /** System scope only (a trigger refuses it elsewhere). false: already in that status. */
  setStatus(id: string, status: OrganizationRecord['status'], at: Date): Promise<boolean>
  /** System scope only (a trigger refuses it elsewhere). Replaces the limits as a whole. */
  setLimits(id: string, limits: OrganizationLimits): Promise<void>
  /** System scope only. `settings.modules` becomes this; the other keys stay (plan 09 P2). */
  setModules(id: string, modules: Record<string, boolean>): Promise<void>
  /** Name and settings keys of the agency the transaction is scoped to; other keys stay. */
  update(id: string, change: { name?: string; settings?: Record<string, unknown> }): Promise<void>
}

/** The agency's look as stored; every field null when the agency never changed it. */
export interface BrandingRecord {
  logoKey: string | null
  /** `#rrggbb` in lower case; null: Feedway's orange */
  primaryColor: string | null
  /** The text on `primaryColor`; null exactly when the colour is */
  onPrimary: 'light' | 'dark' | null
  emailFooter: string | null
}

export interface BrandingRepository {
  /** The logo of the agency the transaction is scoped to; null without one. */
  logoKey(organizationId: string): Promise<string | null>
  /** The whole look of the agency the transaction is scoped to (nulls without a row). */
  read(organizationId: string): Promise<BrandingRecord>
  /** Creates the row on the first change; the logo stays as it is. */
  setLook(
    organizationId: string,
    change: {
      primaryColor: string | null
      onPrimary: 'light' | 'dark' | null
      emailFooter: string | null
      updatedBy: string
    },
  ): Promise<void>
  /** Creates the row on the first logo; null removes the logo and keeps the row. */
  setLogo(
    organizationId: string,
    change: { logoKey: string | null; updatedBy: string },
  ): Promise<void>
}

export interface OrgMemberRecord {
  organizationId: string
  userId: string
  role: OrgRole
  status: 'active' | 'disabled'
}

export interface UserOrganizationRecord extends OrgMemberRecord {
  name: string
  slug: string
  organizationStatus: 'active' | 'suspended'
  /** `settings.require2fa` of the agency; null when it keeps the platform rule. */
  require2fa: TwoFactorPolicy | null
  /** `branding.logo_key`: null without a logo. */
  logoKey: string | null
  /** `settings.timezone` as stored; `storedTimeZone` reads it (D-58, D-78). */
  timezone: string | null
  /** `settings.modules` as stored; `isModuleEnabled` reads it (plan 09 P2). */
  modules: unknown
  /** `settings.agents` as stored; `storedAgentSettings` reads it (plan 10 Task M2). */
  agents: unknown
}

export interface OrgMembersRepository {
  /** Every membership of the user, disabled ones included: the caller filters. */
  listForUser(userId: string): Promise<UserOrganizationRecord[]>
  find(organizationId: string, userId: string): Promise<OrgMemberRecord | null>
  /** Same, with the person's roles in the agency's workspaces (`rolesOf`), in one read. */
  findWithRoles(
    organizationId: string,
    userId: string,
  ): Promise<(OrgMemberRecord & { workspaceRoles: ReadonlyMap<string, WorkspaceRole> }) | null>
  /** Same, and locks the row until the transaction ends: checks on it hold until the commit. */
  findForUpdate(organizationId: string, userId: string): Promise<OrgMemberRecord | null>
  /** Memberships in any agency, disabled ones and suspended agencies included. */
  organizationCount(userId: string): Promise<number>
  /** Leaves an existing membership as it is (a retried activation). */
  addIfMissing(member: { organizationId: string; userId: string; role: OrgRole }): Promise<void>
  /** Every member of the agency, disabled ones included. */
  listForOrganization(organizationId: string): Promise<OrgMemberRecord[]>
  /** Members of the agency, disabled ones included: each holds a seat. */
  count(organizationId: string): Promise<number>
  /**
   * Seat counts and new invites of one agency go one at a time until the transaction ends, so
   * two invites cannot both take the last seat.
   */
  lockSeats(organizationId: string): Promise<void>
  /** false: the membership is gone or already had this status. */
  setStatus(
    organizationId: string,
    userId: string,
    status: OrgMemberRecord['status'],
  ): Promise<boolean>
  /**
   * Changes the role only if it is still `from` and the membership is active; false otherwise
   * (a concurrent change).
   */
  setRole(organizationId: string, userId: string, from: OrgRole, to: OrgRole): Promise<boolean>
}

export type InvitePurpose = 'bootstrap' | 'invite' | 'organization_owner'

export interface InviteRecord {
  id: string
  organizationId: string | null
  purpose: InvitePurpose
  email: string
  existingUserId: string | null
  reservedUserId: string | null
  invitedBy: string | null
  orgRole: OrgRole | null
  memberships: { workspaceId: string; role: WorkspaceRole }[]
  expiresAt: Date
  usedAt: Date | null
  createdAt: Date
}

export interface NewInvite {
  id: string
  organizationId: string | null
  purpose: InvitePurpose
  email: string
  existingUserId: string | null
  tokenHash: Buffer
  invitedBy: string | null
  orgRole: OrgRole | null
  memberships: { workspaceId: string; role: WorkspaceRole }[]
  expiresAt: Date
}

export interface InvitesRepository {
  create(invite: NewInvite): Promise<void>
  /** An unused, unexpired invite, without locking it (to describe the link). */
  findValid(tokenHash: Buffer, now: Date): Promise<InviteRecord | null>
  /**
   * Locks an unused, unexpired invite until the transaction ends; null otherwise. Never waits:
   * `CONFLICT` while another activation of the same link holds it.
   */
  lockForActivation(tokenHash: Buffer, now: Date): Promise<InviteRecord | null>
  /** false: someone else used it first. */
  markUsed(id: string, at: Date): Promise<boolean>
  /**
   * The id the activated account will get, so a retried activation reuses it. Sets it only once:
   * read `reservedUserId` from `lockForActivation` before reserving.
   */
  reserveUserId(id: string, userId: string): Promise<void>
  /** The agency a bootstrap activation created, so a retry finds it again. */
  setOrganization(id: string, organizationId: string): Promise<void>
  /** Ends every open link of this purpose (a new bootstrap link replaces the old ones). */
  expireOpen(purpose: InvitePurpose, at: Date): Promise<void>
  /** Unused, unexpired invites of the agency: each will take a seat. */
  countOpen(organizationId: string, now: Date): Promise<number>
  /** One open invite of the agency (purpose `invite`), without locking it. */
  findOpen(organizationId: string, id: string, now: Date): Promise<InviteRecord | null>
  /** Open invites this person sent, in every agency. System scope only. */
  listOpenSentBy(userId: string, now: Date): Promise<InviteRecord[]>
  /** The agency's own open invites (purpose `invite`), oldest first. */
  listOpen(organizationId: string, now: Date): Promise<InviteRecord[]>
  /**
   * One open invite of the agency (purpose `invite`), locked until the transaction ends; null
   * otherwise. Never waits: `CONFLICT` while an activation of it holds the row.
   */
  findOpenForUpdate(organizationId: string, id: string, now: Date): Promise<InviteRecord | null>
  /** A new link for the same invite: the old token stops working. */
  /** A new link, sent by `invitedBy`: who resends it is who the activation checks. */
  replaceToken(id: string, tokenHash: Buffer, expiresAt: Date, invitedBy: string): Promise<void>
  /** Ends the link now: it stops working and frees its seat. */
  expire(id: string, at: Date): Promise<void>
  /**
   * Ends every open link of the agency for this person (by address or by account), whatever
   * its purpose; returns how many.
   */
  expireOpenFor(
    organizationId: string,
    person: { email: string; userId: string },
    at: Date,
  ): Promise<number>
}

export interface WorkspaceRecord {
  id: string
  organizationId: string
  name: string
  slug: string
  logoKey: string | null
  /** Local time `HH:MM`; null means no default. */
  defaultPostTime: string | null
  /** «Sposta negli Eliminati le bozze non toccate da» 30, 60 or 90 days; null «Mai» (D-124) */
  draftRetentionDays: number | null
  archivedAt: Date | null
  createdAt: Date
}

export interface WorkspacesRepository {
  /** Archived ones included (they stay readable); a Member sees only their own. */
  listVisible(actor: OrgActor): Promise<WorkspaceRecord[]>
  findVisibleById(actor: OrgActor, id: string): Promise<WorkspaceRecord | null>
  /**
   * Same, and locks the row until the transaction ends: changes to one workspace and to its
   * members go one at a time, so the checks on it hold until the commit.
   */
  findVisibleByIdForUpdate(actor: OrgActor, id: string): Promise<WorkspaceRecord | null>
  /**
   * One workspace of the agency, for an activation that adds its invited roles: shares the row
   * lock with the changes above, so an archiving that commits first is seen.
   */
  findForShare(organizationId: string, id: string): Promise<WorkspaceRecord | null>
  /**
   * One workspace of the agency, read without a lock and without a person: the worker's look at
   * whether a client is archived (D-70, R7), which must not wait on an archiving holding the row.
   */
  findById(organizationId: string, id: string): Promise<WorkspaceRecord | null>
  countActive(organizationId: string): Promise<number>
  /** Archived workspaces keep their slug. */
  slugExists(organizationId: string, slug: string): Promise<boolean>
  /**
   * New workspaces of one agency go one at a time until the transaction ends, so two of them
   * cannot both take the last slot or the same slug.
   */
  lockCreation(organizationId: string): Promise<void>
  create(workspace: {
    id: string
    organizationId: string
    name: string
    slug: string
  }): Promise<WorkspaceRecord>
  rename(organizationId: string, id: string, name: string): Promise<void>
  /** `HH:MM`, or null to clear it. */
  setDefaultPostTime(organizationId: string, id: string, value: string | null): Promise<void>
  /** 30, 60 or 90, or null for «Mai». */
  setDraftRetentionDays(organizationId: string, id: string, value: number | null): Promise<void>
  /** false: already archived. */
  archive(organizationId: string, id: string, at: Date): Promise<boolean>
}

export interface WorkspaceMembershipRecord {
  userId: string
  workspaceId: string
  workspaceName: string
  role: WorkspaceRole
}

export interface WorkspaceMembersRepository {
  /** Every workspace role in the agency, with the workspace name, for the user list. */
  listForOrganization(organizationId: string): Promise<WorkspaceMembershipRecord[]>
  /** workspaceId → role of the user in that agency, to build the `OrgActor`. */
  rolesOf(organizationId: string, userId: string): Promise<ReadonlyMap<string, WorkspaceRole>>
  /** Leaves an existing membership as it is (a retried activation). */
  addIfMissing(member: {
    organizationId: string
    workspaceId: string
    userId: string
    role: WorkspaceRole
  }): Promise<void>
  /** The members of one workspace with their role. */
  listForWorkspace(
    organizationId: string,
    workspaceId: string,
  ): Promise<{ userId: string; role: WorkspaceRole }[]>
  /** The user's role in the workspace, locking the row until the transaction ends. */
  findForUpdate(
    organizationId: string,
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceRole | null>
  /** false: the user already has a role there. */
  add(member: {
    organizationId: string
    workspaceId: string
    userId: string
    role: WorkspaceRole
  }): Promise<boolean>
  /** Changes the role only if it is still `from`; false otherwise (a concurrent change). */
  setRole(
    organizationId: string,
    workspaceId: string,
    userId: string,
    from: WorkspaceRole,
    to: WorkspaceRole,
  ): Promise<boolean>
  /** The user's roles in workspaces of the agency that are not archived, except `exceptWorkspaceId`. */
  countInActiveWorkspaces(
    organizationId: string,
    userId: string,
    exceptWorkspaceId: string,
  ): Promise<number>
  /** false: the user had no role there. */
  remove(organizationId: string, workspaceId: string, userId: string): Promise<boolean>
  /** Takes the user out of every workspace of the agency; returns how many. */
  removeAllForUser(organizationId: string, userId: string): Promise<number>
}

/** Platform-wide settings (`settings` table), outside any agency. */
export interface PlatformSettingsRepository {
  set(key: string, value: unknown, updatedBy: string | null): Promise<void>
  /** The stored value; undefined when the key was never set. */
  get(key: string): Promise<unknown>
}
