import {
  UPLOAD_LINK_KINDS,
  MEDIA_KINDS,
  MEDIA_STATUSES,
  PUBLIC_TOKEN_LENGTH,
  VARIANT_PURPOSES,
  VARIANT_RECIPE,
  VARIANT_STATUSES,
} from '@app/domain'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { bytea, createdAt, inList, tz, updatedAt } from '../columns.js'
import { organizationMembers, organizations } from '../organizations/schema.js'
import { workspaces } from '../workspaces/schema.js'

// The media module (spec §13, plan 04 Task 8): every table carries the agency, and the
// composite keys keep a file, its folder and its library entry inside one workspace.

const bytes = (name: string) => bigint(name, { mode: 'number' })

/** A file of a workspace, as uploaded; its copies are `media_variants`. */
export const media = pgTable(
  'media',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    workspaceId: uuid('workspace_id').notNull(),
    // information only: the file stays when that person leaves the agency
    uploadedBy: uuid('uploaded_by').notNull(),
    // true: the client chose it on the page of «Chiedi file al cliente», uploadedBy made the link;
    // null for every file before migration 0047 and for the rest (control 29/12)
    fromClientLink: boolean('from_client_link'),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('uploading'),
    // shown only, never part of a path (§15.4)
    originalName: text('original_name').notNull(),
    // read from the bytes
    mime: text('mime').notNull(),
    sizeBytes: bytes('size_bytes').notNull(),
    // hex sha256 of the whole file, null until the upload is complete
    sha256: text('sha256'),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    fps: doublePrecision('fps'),
    videoCodec: text('video_codec'),
    audioCodec: text('audio_codec'),
    analysis: jsonb('analysis'),
    // the worker's step and percentage (plan 04 M4)
    progress: jsonb('progress'),
    // why the file is failed (MediaFailure), and what the worker corrected or proposes
    failure: jsonb('failure'),
    checks: jsonb('checks'),
    // the worker's turns (plan 04 Task 10): how many times it picked the file, and when last;
    // the latest start of an agency's files is when the agency was last served
    processingAttempts: integer('processing_attempts').notNull().default(0),
    processingStartedAt: tz('processing_started_at'),
    // the original file; null once removed (a photo's, as soon as its variant is ready)
    storageKey: text('storage_key'),
    deletedAt: tz('deleted_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // targets of the composite foreign keys
    unique('media_organization_id').on(t.organizationId, t.id),
    unique('media_workspace_id').on(t.organizationId, t.workspaceId, t.id),
    // the library, newest first
    index('media_workspace_created_idx').on(t.organizationId, t.workspaceId, t.createdAt, t.id),
    // the files waiting for the worker, and the turn of each agency
    index('media_processing_idx')
      .on(t.organizationId, t.createdAt, t.id)
      .where(sql`${t.status} = 'processing'`),
    index('media_processing_started_idx').on(t.organizationId, t.processingStartedAt),
    foreignKey({
      name: 'media_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }),
    check('media_kind', inList('kind', MEDIA_KINDS)),
    check('media_status', inList('status', MEDIA_STATUSES)),
    check('media_deleted', sql`(${t.status} = 'deleted') = (${t.deletedAt} is not null)`),
    check('media_size', sql`${t.sizeBytes} >= 0`),
    check('media_sha256', sql`${t.sha256} is null or ${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('media_original_name', sql`char_length(${t.originalName}) between 1 and 255`),
    // a deleted file keeps the reason it failed
    check('media_failure', sql`${t.status} <> 'failed' or ${t.failure} is not null`),
    check('media_processing_attempts', sql`${t.processingAttempts} >= 0`),
  ],
)

/**
 * A copy of a file made by the worker: one per purpose and recipe. `recipe` is `''` for the
 * copies made when the file is processed, the fingerprint of a crop, a frame… for the copies
 * made when a post is scheduled (plan 07 P4).
 */
export const mediaVariants = pgTable(
  'media_variants',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    mediaId: uuid('media_id').notNull(),
    purpose: text('purpose').notNull(),
    storageKey: text('storage_key').notNull(),
    // the address on the public host (§16.1); never for the panel's own preview
    publicToken: text('public_token'),
    mime: text('mime').notNull(),
    sizeBytes: bytes('size_bytes').notNull(),
    width: integer('width'),
    height: integer('height'),
    recipe: text('recipe').notNull().default(''),
    status: text('status').notNull().default('ready'),
    // why a copy with a recipe could not be made (a code)
    failure: text('failure'),
    // the worker's turns on a copy with a recipe (plan 07 Task 6), as for the files: the last
    // start of an agency's copies says when it was served; a copy picked too often fails
    attempts: integer('attempts').notNull().default(0),
    startedAt: tz('started_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('media_variants_one_per_recipe').on(t.organizationId, t.mediaId, t.purpose, t.recipe),
    unique('media_variants_token_unique').on(t.publicToken),
    index('media_variants_pending_idx')
      .on(t.createdAt)
      .where(sql`status = 'pending'`),
    index('media_variants_started_idx').on(t.organizationId, t.startedAt),
    foreignKey({
      name: 'media_variants_media_fk',
      columns: [t.organizationId, t.mediaId],
      foreignColumns: [media.organizationId, media.id],
    }).onDelete('cascade'),
    check('media_variants_purpose', inList('purpose', VARIANT_PURPOSES)),
    check(
      'media_variants_preview_private',
      sql`${t.purpose} <> 'preview' or ${t.publicToken} is null`,
    ),
    check(
      'media_variants_public_token',
      sql.raw(
        `public_token is null or public_token ~ '^[A-Za-z0-9_-]{${String(PUBLIC_TOKEN_LENGTH)}}$'`,
      ),
    ),
    check('media_variants_size', sql`${t.sizeBytes} >= 0`),
    check('media_variants_recipe', sql.raw(`recipe ~ '${VARIANT_RECIPE.source}'`)),
    check('media_variants_status', inList('status', VARIANT_STATUSES)),
    check('media_variants_failure', sql`${t.status} <> 'failed' or ${t.failure} is not null`),
    check('media_variants_attempts', sql`${t.attempts} >= 0`),
  ],
)

/** A folder of a workspace's library (§11.8). */
export const libraryFolders = pgTable(
  'library_folders',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    workspaceId: uuid('workspace_id').notNull(),
    name: text('name').notNull(),
    // null: at the top of the library
    parentId: uuid('parent_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('library_folders_workspace_id').on(t.organizationId, t.workspaceId, t.id),
    foreignKey({
      name: 'library_folders_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }),
    // the parent is a folder of the same workspace
    foreignKey({
      name: 'library_folders_parent_fk',
      columns: [t.organizationId, t.workspaceId, t.parentId],
      foreignColumns: [t.organizationId, t.workspaceId, t.id],
    }),
    // two folders side by side never share a name, whatever the case (plan 04 Task 12)
    uniqueIndex('library_folders_sibling_name').on(
      t.organizationId,
      t.workspaceId,
      sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`lower(${t.name})`,
    ),
    check('library_folders_name', sql`char_length(${t.name}) between 1 and 80`),
    check('library_folders_not_own_parent', sql`${t.parentId} is distinct from ${t.id}`),
  ],
)

/** A file saved in the library: kept for reuse after publication (§11.8, §11.9). */
export const libraryItems = pgTable(
  'library_items',
  {
    organizationId: uuid('organization_id').notNull(),
    workspaceId: uuid('workspace_id').notNull(),
    mediaId: uuid('media_id').notNull(),
    // null: at the top of the library
    folderId: uuid('folder_id'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.mediaId] }),
    index('library_items_folder_idx').on(t.organizationId, t.workspaceId, t.folderId),
    index('library_items_tags_idx').using('gin', t.tags),
    // the file and the folder are of the same workspace
    foreignKey({
      name: 'library_items_media_fk',
      columns: [t.organizationId, t.workspaceId, t.mediaId],
      foreignColumns: [media.organizationId, media.workspaceId, media.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'library_items_folder_fk',
      columns: [t.organizationId, t.workspaceId, t.folderId],
      foreignColumns: [
        libraryFolders.organizationId,
        libraryFolders.workspaceId,
        libraryFolders.id,
      ],
    }),
  ],
)

/**
 * An upload in pieces (plan 04 M3, ADR 021), of one person: what was declared, the pieces
 * received with their sha256, and the media it became once complete.
 */
export const uploadSessions = pgTable(
  'upload_sessions',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    folderId: uuid('folder_id'),
    originalName: text('original_name').notNull(),
    // as declared: the type is read again from the bytes at completion
    mime: text('mime').notNull(),
    sizeBytes: bytes('size_bytes').notNull(),
    // hex sha256 of the first piece, declared at the start: after a reload the panel tells the
    // same file chosen again by name, size and this (ADR 021)
    firstPartSha256: text('first_part_sha256').notNull(),
    // piece number → hex sha256 of the piece received
    parts: jsonb('parts')
      .notNull()
      .default(sql`'{}'::jsonb`),
    expiresAt: tz('expires_at').notNull(),
    completedAt: tz('completed_at'),
    // while a completion joins the pieces: a second one waits instead of copying them again
    completingUntil: tz('completing_until'),
    mediaId: uuid('media_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('upload_sessions_user_idx').on(t.organizationId, t.workspaceId, t.userId),
    foreignKey({
      name: 'upload_sessions_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }),
    foreignKey({
      name: 'upload_sessions_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'upload_sessions_folder_fk',
      columns: [t.organizationId, t.workspaceId, t.folderId],
      foreignColumns: [
        libraryFolders.organizationId,
        libraryFolders.workspaceId,
        libraryFolders.id,
      ],
    }),
    foreignKey({
      name: 'upload_sessions_media_fk',
      columns: [t.organizationId, t.workspaceId, t.mediaId],
      foreignColumns: [media.organizationId, media.workspaceId, media.id],
    }),
    check('upload_sessions_size', sql`${t.sizeBytes} > 0`),
    check('upload_sessions_original_name', sql`char_length(${t.originalName}) between 1 and 255`),
    check('upload_sessions_first_part_sha256', sql`${t.firstPartSha256} ~ '^[0-9a-f]{64}$'`),
    check('upload_sessions_completed', sql`(${t.completedAt} is null) = (${t.mediaId} is null)`),
  ],
)

// The ways a file reaches the library from an agent (spec agenti e MCP §6.3, §7; plan 10 Task
// M5): a page `/carica/<token>` the person opens, an address to `PUT` one declared file, an
// address on the internet the worker downloads. The token's SHA-256 only, unique: the public
// entry finds the link by it, the one read without a scope. What arrived is kept on the row.
export const uploadLinks = pgTable(
  'upload_links',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    workspaceId: uuid('workspace_id').notNull(),
    // where the files go; a folder deleted meanwhile sends them to the top of the library
    folderId: uuid('folder_id'),
    // the person the files are uploaded as: their access is checked again at every file
    createdBy: uuid('created_by').notNull(),
    // the agent's connection that asked for it, and the app's name («Claude»)
    connectionId: uuid('connection_id'),
    clientName: text('client_name').notNull(),
    kind: text('kind').notNull(),
    // null for `url`: nobody opens it
    tokenHash: bytea('token_hash'),
    maxFiles: integer('max_files').notNull(),
    // `put`: name, type and size declared; `url`: the host only, never the address
    declared: jsonb('declared'),
    mediaIds: uuid('media_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    // the files refused: name and code, never their content
    failures: jsonb('failures')
      .notNull()
      .default(sql`'[]'::jsonb`),
    expiresAt: tz('expires_at').notNull(),
    // `url`: the download ended, well or not; `put`: its one file arrived
    usedAt: tz('used_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('upload_links_token_hash_idx').on(t.tokenHash),
    index('upload_links_workspace_idx').on(t.organizationId, t.workspaceId),
    foreignKey({
      name: 'upload_links_workspace_fk',
      columns: [t.organizationId, t.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }),
    foreignKey({
      name: 'upload_links_member_fk',
      columns: [t.organizationId, t.createdBy],
      foreignColumns: [organizationMembers.organizationId, organizationMembers.userId],
    }).onDelete('cascade'),
    check('upload_links_kind', inList('kind', UPLOAD_LINK_KINDS)),
    check(
      'upload_links_token',
      sql`(${t.kind} = 'url') = (${t.tokenHash} is null) and (${t.tokenHash} is null or octet_length(${t.tokenHash}) = 32)`,
    ),
    check('upload_links_max_files', sql`${t.maxFiles} between 1 and 50`),
    check('upload_links_client_name', sql`char_length(${t.clientName}) between 1 and 100`),
  ],
)
