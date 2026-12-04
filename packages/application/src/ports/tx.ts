import type { AgentConnectionsRepository, AgentGrantsRepository } from './agent-connections.js'
import type { ApiTokensRepository } from './api-tokens.js'
import type {
  ConnectionAttemptsRepository,
  ConnectionsRepository,
  SocialAccountsRepository,
  WorkspaceAccountsRepository,
} from './accounts.js'
import type { AuditLog } from './audit-log.js'
import type { AgentPreviewsRepository } from './agent-previews.js'
import type { IdempotencyKeysRepository } from './idempotency-keys.js'
import type { BulkImportsRepository } from './bulk-imports.js'
import type { BackupsRepository } from './backups.js'
import type { SystemHeartbeatsRepository } from './heartbeats.js'
import type { MaintenanceRunsRepository } from './maintenance-runs.js'
import type { IntegrationsRepository } from './integration-store.js'
import type { MediaRepository } from './media.js'
import type { ContentSettingsRepository } from './content-settings.js'
import type { InsightsRepository } from './insights.js'
import type { PlanRepository } from './plan.js'
import type { PostRepository } from './posts.js'
import type { ShareLinksRepository } from './share-links.js'
import type { TimeSlotsRepository } from './time-slots.js'
import type {
  NotificationPrefsRepository,
  NotificationsRepository,
  TelegramLinksRepository,
} from './notifications.js'
import type { Outbox, PublishingRepository } from './publishing.js'
import type { UploadSessionsRepository } from './uploads.js'
import type { UploadLinksRepository } from './upload-links.js'
import type {
  BrandingRepository,
  CredentialsRepository,
  DataExportsRepository,
  EmailChangesRepository,
  InvitesRepository,
  KnownDevicesRepository,
  OrganizationsRepository,
  OrgMembersRepository,
  PlatformSettingsRepository,
  SessionsRepository,
  UsersRepository,
  WorkspaceMembersRepository,
  WorkspacesRepository,
} from './repositories.js'

import type { OrganizationKeysRepository } from './organization-keys.js'

export type { OrganizationKeyRecord, OrganizationKeysRepository } from './organization-keys.js'

/**
 * One database transaction with its scope already set (organization, user or system).
 * Repositories that read agency data take the `OrgActor` and filter in SQL too: row level
 * security is the second barrier, not the only one. Repositories are added here as the
 * modules that own them arrive.
 */
export interface Tx {
  users: UsersRepository
  sessions: SessionsRepository
  credentials: CredentialsRepository
  emailChanges: EmailChangesRepository
  knownDevices: KnownDevicesRepository
  dataExports: DataExportsRepository
  organizations: OrganizationsRepository
  orgMembers: OrgMembersRepository
  organizationKeys: OrganizationKeysRepository
  branding: BrandingRepository
  invites: InvitesRepository
  workspaces: WorkspacesRepository
  workspaceMembers: WorkspaceMembersRepository
  platformSettings: PlatformSettingsRepository
  integrations: IntegrationsRepository
  accounts: SocialAccountsRepository
  connections: ConnectionsRepository
  connectionAttempts: ConnectionAttemptsRepository
  workspaceAccounts: WorkspaceAccountsRepository
  media: MediaRepository
  uploads: UploadSessionsRepository
  posts: PostRepository
  plan: PlanRepository
  insights: InsightsRepository
  shareLinks: ShareLinksRepository
  uploadLinks: UploadLinksRepository
  agentConnections: AgentConnectionsRepository
  agentGrants: AgentGrantsRepository
  apiTokens: ApiTokensRepository
  idempotencyKeys: IdempotencyKeysRepository
  agentPreviews: AgentPreviewsRepository
  publishing: PublishingRepository
  outbox: Outbox
  notifications: NotificationsRepository
  notificationPrefs: NotificationPrefsRepository
  telegramLinks: TelegramLinksRepository
  contentSettings: ContentSettingsRepository
  timeSlots: TimeSlotsRepository
  bulkImports: BulkImportsRepository
  heartbeats: SystemHeartbeatsRepository
  backups: BackupsRepository
  maintenanceRuns: MaintenanceRunsRepository
  audit: AuditLog
}
