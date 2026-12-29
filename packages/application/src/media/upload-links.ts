import {
  DomainError,
  PANEL_UPLOAD_LINK_TTL_MS,
  SNIFF_BYTES,
  UPLOAD_LINK_TTL_MS,
  UPLOAD_PAGE_MAX_FILES,
  URL_IMPORT_TIMEOUT_MS,
  checkStorage,
  declaredKind,
  directDownloadUrl,
  isUploadDeclaredType,
  mediaPrefix,
  mediaVariantKey,
  parseLimits,
  readDeclaredUpload,
  scopesUpTo,
  sniffMedia,
  storedAgentSettings,
  storedTimeZone,
  uploadLinkState,
  type DeclaredUpload,
  type OrgActor,
  type UploadLinkState,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { JobQueue } from '../ports/job-queue.js'
import type { Logger } from '../ports/logger.js'
import type { RateLimiter } from '../ports/rate-limiter.js'
import type { NewSha256 } from '../ports/sha256.js'
import type { Storage, StoredObject } from '../ports/storage.js'
import type { TokenService } from '../ports/token-service.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import type { MediaImportUrlJobData } from '../ports/job-queue.js'
import type { UploadLinkFailure, UploadLinkRecord } from '../ports/upload-links.js'
import { DownloadError, type DownloadedFile, type UrlDownloader } from '../ports/url-downloader.js'
import { assertActiveOrganization } from '../workspaces/index.js'
import { mediaDto, openLibrary, type MediaDto } from './library.js'
import { folderNotFound } from './folders.js'
import { displayName, fittedName } from './uploads.js'
import { activeGrantScopes } from '../agents/index.js'

// Files from an agent (spec agenti e MCP §6.3, §8.6, plan 10 Task M5). A link is asked by the
// person through their agent and brings files into one client's library, as that person: the
// page `/carica/<token>` (Claude on the web and on the phone), one `PUT` of a declared file
// (Claude Code), or a download the worker makes from an address (ChatGPT's attachments, Drive,
// Dropbox). At every file the person, their role, the agency and the agent's connection are read
// again, so a link stops with whatever would stop the person in the panel.

export const UPLOAD_LINK_PATH = '/carica/'

/** Files an agent's connection brings, every way (spec agenti e MCP §8.4). */
export const AGENT_FILE_LIMIT = { limit: 30, windowMs: 10 * 60_000 }

/** The installation's limits (MEDIA_MAX_*, MEDIA_WORKSPACE_MAX_BYTES). */
export interface ImportLimits {
  maxImageBytes: number
  maxVideoBytes: number
  /** null: none */
  workspaceMaxBytes: number | null
}

/** What putting a file into the library needs. */
export interface ImportDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  storage: Storage
  queue: Pick<JobQueue, 'send'>
  logger: Logger
  sha256: NewSha256
  limits: ImportLimits
}

/** What making a link needs: the MCP server, which never touches a file. */
export interface UploadLinkDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  tokens: Pick<TokenService, 'generate'>
  queue: Pick<JobQueue, 'send'>
  /** PUBLIC_URL: the page and the `PUT` answer there; null: no link can be made */
  publicUrl: URL | null
  limits: ImportLimits
}

/** The agent that asked: the link stops when its connection does. */
export interface LinkAgent {
  /** null: asked from the panel («Chiedi file al cliente»), for the client to open */
  connectionId: string | null
  /** «Claude», «ChatGPT»: what the page says */
  clientName: string
}

/** The address to download may carry a token: it is never logged. */
export type MediaImportUrlJob = MediaImportUrlJobData & { organizationId: string }

const linkNotFound = () => new DomainError('NOT_FOUND', 'Link di caricamento non trovato')
/** One answer for a token unknown, expired, used or of a person who lost access. */
const linkGone = () =>
  new DomainError('NOT_FOUND', 'Questo link di caricamento non è più attivo', { reason: 'gone' })
const unsupported = () =>
  new DomainError('UNSUPPORTED_FILE_TYPE', 'Si caricano solo foto e video (JPEG, PNG, HEIC, MP4…)')
const tooLarge = (limit: number) =>
  new DomainError(
    'FILE_TOO_LARGE',
    `Il file può pesare al massimo ${String(Math.floor(limit / 1_000_000))} MB`,
    { limit },
  )

/** A workspace whose files may change: the agency active, the workspace not archived. */
async function assertWritable(tx: Tx, organizationId: string, archivedAt: Date | null) {
  await assertActiveOrganization(tx, organizationId)
  if (archivedAt !== null)
    throw new DomainError('CONFLICT', 'Il cliente è archiviato: i suoi file non si modificano')
}

/** Space for `bytes` more in the agency and in the workspace, counting the open uploads. */
async function assertRoom(
  tx: Tx,
  deps: { clock: Clock; limits: ImportLimits },
  organizationId: string,
  workspaceId: string,
  bytes: number,
) {
  const organization = await assertActiveOrganization(tx, organizationId)
  const now = deps.clock.now()
  const used = await tx.media.storageUsed(organizationId, workspaceId)
  const reserved = await tx.uploads.reservedBytes(organizationId, workspaceId, now)
  const check = checkStorage(
    { limits: parseLimits(organization.limits), workspaceMaxBytes: deps.limits.workspaceMaxBytes },
    {
      organization: used.organization + reserved.organization,
      workspace: used.workspace + reserved.workspace,
    },
    bytes,
  )
  if (!check.ok)
    throw new DomainError(
      'LIMIT_REACHED',
      check.scope === 'organization'
        ? 'L’agenzia ha finito lo spazio per i file'
        : 'Il cliente ha finito lo spazio per i file',
      { scope: check.scope, limit: check.limit },
    )
}

function checkFolder(folderId: string | null | undefined): string | null {
  const id = folderId ?? null
  if (id !== null && !isUuid(id))
    throw new DomainError('VALIDATION', 'Cartella non trovata', { field: 'folderId' })
  return id
}

/** The library the files go to, as the person may write it now. */
async function openTarget(tx: Tx, actor: OrgActor, workspaceId: string, folderId: string | null) {
  const { workspace } = await openLibrary(tx, actor, workspaceId)
  await assertWritable(tx, actor.organizationId, workspace.archivedAt)
  if (
    folderId !== null &&
    !(await tx.media.folderExists(actor.organizationId, workspace.id, folderId))
  )
    throw new DomainError('VALIDATION', 'Cartella non trovata', { field: 'folderId' })
  return workspace
}

/** What an agent declares; checked before it becomes a `DeclaredUpload`. */
export interface UploadDeclaration {
  name: string
  type: string
  sizeBytes: number
}

function checkDeclared(input: UploadDeclaration, limits: ImportLimits): DeclaredUpload {
  const name = displayName(input.name)
  const { type } = input
  if (!isUploadDeclaredType(type)) throw unsupported()
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1)
    throw new DomainError('VALIDATION', 'Dimensione non valida', { field: 'sizeBytes' })
  const max = declaredKind(type) === 'image' ? limits.maxImageBytes : limits.maxVideoBytes
  if (input.sizeBytes > max) throw tooLarge(max)
  return { name, type, sizeBytes: input.sizeBytes }
}

export interface CreateUploadLinkInput {
  workspaceId: string
  folderId?: string | null
  /** `page`: a page for up to 20 files; `put`: one declared file sent with a `PUT` */
  kind: 'page' | 'put'
  /** what the `PUT` will bring: its bytes must be these */
  declared?: UploadDeclaration
  agent: LinkAgent
  /** how long it stays open; else the kind's own */
  ttlMs?: number
}

export interface CreatedUploadLink {
  linkId: string
  kind: 'page' | 'put'
  /** the address with the token: given once, never stored */
  url: string
  expiresAt: Date
  maxFiles: number
}

/** A page or a `PUT` for the person's files, in a library they may upload to. */
export async function createUploadLink(
  deps: UploadLinkDeps,
  actor: OrgActor,
  input: CreateUploadLinkInput,
): Promise<CreatedUploadLink> {
  const { publicUrl } = deps
  if (publicUrl === null)
    throw new DomainError('CONFLICT', 'Manca l’indirizzo pubblico di Feedway (PUBLIC_URL)', {
      reason: 'public_url_missing',
    })
  const folderId = checkFolder(input.folderId)
  let declared: DeclaredUpload | null = null
  if (input.kind === 'put') {
    if (!input.declared)
      throw new DomainError('VALIDATION', 'Servono nome, tipo e peso del file', {
        field: 'declared',
      })
    declared = checkDeclared(input.declared, deps.limits)
  }
  const { organizationId } = actor
  const now = deps.clock.now()
  const { token, hash } = deps.tokens.generate()
  const link = await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const workspace = await openTarget(tx, actor, input.workspaceId, folderId)
    if (declared) await assertRoom(tx, deps, organizationId, workspace.id, declared.sizeBytes)
    return tx.uploadLinks.create({
      id: deps.ids.newId(),
      organizationId,
      workspaceId: workspace.id,
      folderId,
      createdBy: actor.userId,
      connectionId: input.agent.connectionId,
      clientName: input.agent.clientName.slice(0, 100),
      kind: input.kind,
      tokenHash: hash,
      maxFiles: input.kind === 'page' ? UPLOAD_PAGE_MAX_FILES : 1,
      declared,
      expiresAt: new Date(now.getTime() + (input.ttlMs ?? UPLOAD_LINK_TTL_MS[input.kind])),
    })
  })
  const path = `${UPLOAD_LINK_PATH}${token}${input.kind === 'put' ? '/file' : ''}`
  return {
    linkId: link.id,
    kind: input.kind,
    url: new URL(path, publicUrl).toString(),
    expiresAt: link.expiresAt,
    maxFiles: link.maxFiles,
  }
}

/** The name the page of a link asked from the panel goes by: no agent behind it. */
export const PANEL_LINK_CLIENT_NAME = 'Feedway'

/** A page of «Chiedi file al cliente», asked from the panel: no agent's chat behind it. */
const isPanelLink = (link: Pick<UploadLinkRecord, 'kind' | 'connectionId' | 'clientName'>) =>
  link.kind === 'page' && link.connectionId === null && link.clientName === PANEL_LINK_CLIENT_NAME

/**
 * «Chiedi file al cliente» (2.2.7): the same page an agent's chat makes, asked from the client's
 * library, open three days. The files arrive as the person who asked, with their access checked
 * again at every file, as for a chat's link.
 */
export function createPanelUploadLink(
  deps: UploadLinkDeps,
  actor: OrgActor,
  input: { workspaceId: string; folderId?: string | null },
): Promise<CreatedUploadLink> {
  return createUploadLink(deps, actor, {
    workspaceId: input.workspaceId,
    folderId: input.folderId ?? null,
    kind: 'page',
    agent: { connectionId: null, clientName: PANEL_LINK_CLIENT_NAME },
    ttlMs: PANEL_UPLOAD_LINK_TTL_MS,
  }).catch((error: unknown) => {
    // in the panel a folder that is not there is «not found», as for the folders' own routes
    if (
      error instanceof DomainError &&
      error.code === 'VALIDATION' &&
      error.details?.field === 'folderId'
    )
      throw folderNotFound()
    throw error
  })
}

export interface ImportFromUrlInput {
  workspaceId: string
  folderId?: string | null
  url: string
  /** the file's name in the library; else the one the server gives */
  name?: string
  agent: LinkAgent
}

/**
 * Asks the worker to download a file into the library (only the worker reaches the internet):
 * the answer is the link to follow, whose file arrives in seconds or minutes.
 */
export async function importMediaFromUrl(
  deps: Omit<UploadLinkDeps, 'tokens' | 'publicUrl'>,
  actor: OrgActor,
  input: ImportFromUrlInput,
): Promise<{ linkId: string; expiresAt: Date }> {
  const url = directDownloadUrl(input.url)
  if (!url)
    throw new DomainError('VALIDATION', 'Serve un indirizzo https, senza nome utente o password', {
      field: 'url',
    })
  const folderId = checkFolder(input.folderId)
  const name = input.name === undefined ? null : displayName(input.name)
  const { organizationId } = actor
  const now = deps.clock.now()
  const link = await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const workspace = await openTarget(tx, actor, input.workspaceId, folderId)
    return tx.uploadLinks.create({
      id: deps.ids.newId(),
      organizationId,
      workspaceId: workspace.id,
      folderId,
      createdBy: actor.userId,
      connectionId: input.agent.connectionId,
      clientName: input.agent.clientName.slice(0, 100),
      kind: 'url',
      tokenHash: null,
      maxFiles: 1,
      declared: name === null ? null : { name },
      expiresAt: new Date(now.getTime() + UPLOAD_LINK_TTL_MS.url),
    })
  })
  const job: MediaImportUrlJob = { organizationId, linkId: link.id, url: url.toString() }
  await deps.queue.send('media.import_url', job)
  return { linkId: link.id, expiresAt: link.expiresAt }
}

export interface UploadLinkStatus {
  linkId: string
  kind: UploadLinkRecord['kind']
  workspaceId: string
  folderId: string | null
  state: UploadLinkState
  expiresAt: Date
  maxFiles: number
  /** the files arrived, as the library shows them now (a file deleted since is left out) */
  media: MediaDto[]
  failures: UploadLinkFailure[]
}

/** What arrived from a link, for the person who asked it and still uses that library. */
export async function getUploadLinkStatus(
  deps: { uow: UnitOfWork; clock: Clock },
  actor: OrgActor,
  input: { linkId: string },
): Promise<UploadLinkStatus> {
  const { organizationId } = actor
  if (!isUuid(input.linkId)) throw linkNotFound()
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const link = await tx.uploadLinks.find(organizationId, input.linkId)
    if (link?.createdBy !== actor.userId) throw linkNotFound()
    await openLibrary(tx, actor, link.workspaceId).catch(() => {
      throw linkNotFound()
    })
    const media: MediaDto[] = []
    for (const id of link.mediaIds) {
      const found = await tx.media.findById(organizationId, id)
      if (found?.workspaceId === link.workspaceId && found.status !== 'deleted')
        media.push(await mediaDto(tx, organizationId, found))
    }
    return {
      linkId: link.id,
      kind: link.kind,
      workspaceId: link.workspaceId,
      folderId: link.folderId,
      state: uploadLinkState(link, deps.clock.now()),
      expiresAt: link.expiresAt,
      maxFiles: link.maxFiles,
      media,
      failures: link.failures,
    }
  })
}

/**
 * The person behind a link, as they are now: null when they, their membership, the agency, the
 * agents of the agency or the agent's connection no longer allow bringing files.
 */
async function linkActor(tx: Tx, link: UploadLinkRecord, now: Date): Promise<OrgActor | null> {
  const { organizationId, createdBy: userId } = link
  const user = await tx.users.findById(userId)
  if (user?.status !== 'active') return null
  const member = await tx.orgMembers.find(organizationId, userId)
  if (member?.status !== 'active') return null
  const organization = await tx.organizations.findById(organizationId)
  if (organization?.status !== 'active') return null
  if (link.connectionId !== null) {
    const agents = storedAgentSettings(organization.settings)
    if (!agents.enabled || !scopesUpTo(agents.maxScope).includes('drafts')) return null
    // the agent's connection, or the personal token it was made with (plan 10 Task M9)
    const scopes = await activeGrantScopes(tx, organizationId, link.connectionId, now)
    if (!scopes?.includes('drafts')) return null
  }
  return {
    userId,
    platformRole: user.platformRole,
    organizationId,
    orgRole: member.role,
    memberships: await tx.workspaceMembers.rolesOf(organizationId, userId),
  }
}

/** The first `bytes` of a stream, and the whole stream again. */
async function peek(body: AsyncIterable<Uint8Array>, bytes: number) {
  const iterator = body[Symbol.asyncIterator]()
  const taken: Uint8Array[] = []
  let size = 0
  while (size < bytes) {
    const next = await iterator.next()
    if (next.done) break
    taken.push(next.value)
    size += next.value.byteLength
  }
  const head = new Uint8Array(Math.min(size, bytes))
  let at = 0
  for (const part of taken) {
    if (at >= head.length) break
    const piece = part.subarray(0, head.length - at)
    head.set(piece, at)
    at += piece.length
  }
  async function* whole(): AsyncGenerator<Uint8Array> {
    try {
      yield* taken
      for (;;) {
        const next = await iterator.next()
        if (next.done) return
        yield next.value
      }
    } finally {
      await iterator.return?.()
    }
  }
  // `whole()` not yet started would end without its `finally`: this ends the stream itself
  const close = async () => {
    await iterator.return?.()
  }
  return { head, body: whole(), close }
}

export interface LibraryImportInput {
  workspaceId: string
  folderId: string | null
  name: string
  body: AsyncIterable<Uint8Array>
  /** the size declared before the bytes; null when unknown (chunked) */
  expectedBytes: number | null
  /** the file must be exactly `expectedBytes` (a declared `PUT`) */
  exact: boolean
  /** In the transaction that makes the file, before it: may refuse it (the link is full). */
  beforeCreate?: (tx: Tx, mediaId: string) => Promise<void>
  /** the client chose it on the page of «Chiedi file al cliente» (control 29/12) */
  fromClientLink?: boolean
}

/**
 * One file into the library, as the panel's upload makes it: its type from the bytes, its limit
 * by kind, the space of the agency and of the client checked before and after the bytes, the file
 * `processing` with a wake-up for the worker. Nothing is kept of a file refused.
 */
export async function importIntoLibrary(
  deps: ImportDeps,
  actor: OrgActor,
  input: LibraryImportInput,
): Promise<string> {
  const { organizationId } = actor
  const scope = { organizationId, userId: actor.userId }
  const name = displayName(input.name)
  const highest = Math.max(deps.limits.maxImageBytes, deps.limits.maxVideoBytes)
  if (input.expectedBytes !== null && input.expectedBytes > highest) throw tooLarge(highest)
  await deps.uow.run(scope, async (tx) => {
    const workspace = await openTarget(tx, actor, input.workspaceId, null)
    await assertRoom(tx, deps, organizationId, workspace.id, input.expectedBytes ?? 1)
  })
  const { head, body, close } = await peek(input.body, SNIFF_BYTES)
  const sniffed = sniffMedia(head)
  const max = sniffed?.kind === 'image' ? deps.limits.maxImageBytes : deps.limits.maxVideoBytes
  if (!sniffed || (input.expectedBytes !== null && input.expectedBytes > max)) {
    // nothing more is read: the request or the download is closed by its caller
    await close()
    throw sniffed ? tooLarge(max) : unsupported()
  }
  const mediaId = deps.ids.newId()
  const key = mediaVariantKey(organizationId, mediaId, 'original', sniffed.extension)
  const hash = deps.sha256()
  async function* measured(): AsyncGenerator<Uint8Array> {
    let read = 0
    for await (const chunk of body) {
      read += chunk.byteLength
      if (read > max || (input.exact && input.expectedBytes !== null && read > input.expectedBytes))
        throw tooLarge(input.exact && input.expectedBytes !== null ? input.expectedBytes : max)
      hash.update(chunk)
      yield chunk
    }
  }
  const { size } = await deps.storage.put(key, measured(), { contentType: sniffed.mime })
  try {
    if (size === 0 || (input.exact && size !== input.expectedBytes))
      throw new DomainError('VALIDATION', 'Il file è arrivato incompleto: rimandalo', {
        field: 'body',
      })
    const sha256 = hash.hex()
    await deps.uow.run(scope, async (tx) => {
      // access again: the person, the agency or the client may have changed while it arrived
      const workspace = await openTarget(tx, actor, input.workspaceId, null)
      await tx.media.lockFolders(organizationId, workspace.id)
      // a folder deleted meanwhile: the file goes to the top of the library (P12)
      const folderId =
        input.folderId !== null &&
        (await tx.media.folderExists(organizationId, workspace.id, input.folderId))
          ? input.folderId
          : null
      await tx.uploads.lockReservations(organizationId)
      await assertRoom(tx, deps, organizationId, workspace.id, size)
      await input.beforeCreate?.(tx, mediaId)
      await tx.media.create({
        id: mediaId,
        organizationId,
        workspaceId: workspace.id,
        uploadedBy: actor.userId,
        ...(input.fromClientLink === true && { fromClientLink: true }),
        kind: sniffed.kind,
        status: 'processing',
        originalName: name,
        mime: sniffed.mime,
        sizeBytes: size,
        sha256,
        storageKey: key,
        analysis: null,
        failure: null,
        folderId,
      })
    })
  } catch (error) {
    await deps.storage.deletePrefix(mediaPrefix(organizationId, mediaId))
    throw error
  }
  try {
    await deps.queue.send('media.process', { organizationId, mediaId })
  } catch (error) {
    // the file waits as `processing`: the hourly clean-up wakes the worker for it
    deps.logger.error({ err: error, mediaId }, 'media processing not queued')
  }
  return mediaId
}

/** Feedway's code of a refusal, for the link's list and the agent. */
function failureCode(error: unknown): string | null {
  if (error instanceof DownloadError) return error.code
  if (error instanceof DomainError) return error.code
  return null
}

function failure(name: string, code: string, at: Date): UploadLinkFailure {
  return { name: name.slice(0, 255), code, at: at.toISOString() }
}

/** Ids the public entry finds a link by: the token, in the system scope, nothing more. */
async function linkOfToken(
  deps: { uow: UnitOfWork; tokens: Pick<TokenService, 'hash'> },
  token: string,
) {
  const tokenHash = deps.tokens.hash(token)
  return deps.uow.runAsSystem(
    'public host: upload link by token',
    (tx) => tx.uploadLinks.findByTokenHash(tokenHash),
    { routine: true },
  )
}

export interface UploadPageView {
  /** the client's name: «Carica le foto per Forno Luce» */
  clientName: string
  /** the agency's: «Studio Riva ti chiede dei file» */
  agencyName: string
  /** the agency has a logo: the preview of the link in a chat shows it (prova 0.20.0, punto 12) */
  agencyLogo: boolean
  /** asked from the panel, for the client: the page speaks to them, not to the chat's person */
  fromPanel: boolean
  agentName: string
  folderName: string | null
  expiresAt: Date
  maxFiles: number
  /** the names of the files already arrived */
  received: string[]
  /** the agency's zone (IANA): «il link scade alle 18:30» */
  timeZone: string
  limits: { maxImageBytes: number; maxVideoBytes: number }
}

/** The link of a page and its client, or null when the page would answer «non più attivo». */
async function openPageLink(tx: Tx, organizationId: string, linkId: string, now: Date) {
  const link = await tx.uploadLinks.find(organizationId, linkId)
  if (link?.kind !== 'page' || uploadLinkState(link, now) !== 'open') return null
  const actor = await linkActor(tx, link, now)
  if (!actor) return null
  const workspace = await openTarget(tx, actor, link.workspaceId, null).catch(() => null)
  return workspace ? { link, workspace } : null
}

/**
 * The page of a link, or null for a token unknown, expired, full, of another kind, or of a person
 * who can no longer upload there: one answer for all, as the client's link does.
 */
export async function openUploadPage(
  deps: { uow: UnitOfWork; clock: Clock; tokens: Pick<TokenService, 'hash'>; limits: ImportLimits },
  token: string,
): Promise<UploadPageView | null> {
  const location = await linkOfToken(deps, token)
  if (!location) return null
  const { organizationId } = location
  return deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const open = await openPageLink(tx, organizationId, location.id, deps.clock.now())
    if (!open) return null
    const { link, workspace } = open
    const folders =
      link.folderId === null ? [] : await tx.media.listFolders(organizationId, workspace.id)
    const received: string[] = []
    for (const id of link.mediaIds) {
      const found = await tx.media.findById(organizationId, id)
      if (found && found.status !== 'deleted') received.push(found.originalName)
    }
    const organization = await tx.organizations.findById(organizationId)
    return {
      clientName: workspace.name,
      agencyName: organization?.name ?? '',
      agencyLogo: (await tx.branding.logoKey(organizationId)) !== null,
      fromPanel: isPanelLink(link),
      agentName: link.clientName,
      folderName: folders.find((f) => f.id === link.folderId)?.name ?? null,
      expiresAt: link.expiresAt,
      maxFiles: link.maxFiles,
      received,
      timeZone: storedTimeZone(organization?.settings ?? {}),
      limits: {
        maxImageBytes: deps.limits.maxImageBytes,
        maxVideoBytes: deps.limits.maxVideoBytes,
      },
    }
  })
}

/**
 * The agency's logo (256 px WebP) for the preview of an open page link in a chat (prova 0.20.0,
 * punto 12): under the link's token, checked as the page is; never a file of the client. Null
 * for a link the page would not open, or an agency without a logo.
 */
export async function readUploadLinkLogo(
  deps: { uow: UnitOfWork; clock: Clock; tokens: Pick<TokenService, 'hash'>; storage: Storage },
  token: string,
): Promise<{ object: StoredObject; hash: string } | null> {
  const location = await linkOfToken(deps, token)
  if (!location) return null
  const { organizationId } = location
  const key = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const open = await openPageLink(tx, organizationId, location.id, deps.clock.now())
    return open ? tx.branding.logoKey(organizationId) : null
  })
  if (key === null) return null
  const object = await deps.storage.get(`${key}.webp`)
  return object ? { object, hash: key.slice(key.lastIndexOf('/') + 1) } : null
}

/**
 * Whether a link would take a file of `sizeBytes` now: asked before the first piece of a file
 * sent in pieces lands on the web's disk (ADR 029, the 100 MB limit of Cloudflare's requests).
 * The whole check runs again when the last piece arrives.
 */
export async function uploadLinkTakes(
  deps: { uow: UnitOfWork; clock: Clock; tokens: Pick<TokenService, 'hash'>; limits: ImportLimits },
  token: string,
  sizeBytes: number,
): Promise<
  'yes' | 'gone' | 'too_large' | 'not_declared' | 'no_room_organization' | 'no_room_workspace'
> {
  if (sizeBytes > Math.max(deps.limits.maxImageBytes, deps.limits.maxVideoBytes)) return 'too_large'
  const location = await linkOfToken(deps, token)
  if (!location) return 'gone'
  const { organizationId } = location
  return deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const now = deps.clock.now()
    const link = await tx.uploadLinks.find(organizationId, location.id)
    if (!link || link.kind === 'url' || uploadLinkState(link, now) !== 'open') return 'gone'
    const actor = await linkActor(tx, link, now)
    if (!actor) return 'gone'
    if (link.kind === 'put' && readDeclaredUpload(link.declared)?.sizeBytes !== sizeBytes)
      return 'not_declared'
    // An archived client or a full agency would refuse the file only once all of it has crossed
    // the line: say it at the first piece.
    const workspace = await openTarget(tx, actor, link.workspaceId, null).catch(
      (error: unknown) => {
        if (error instanceof DomainError) return null
        throw error
      },
    )
    if (!workspace) return 'gone'
    try {
      await assertRoom(tx, deps, organizationId, workspace.id, sizeBytes)
    } catch (error) {
      if (error instanceof DomainError && error.code === 'LIMIT_REACHED')
        return error.details?.scope === 'organization'
          ? 'no_room_organization'
          : 'no_room_workspace'
      throw error
    }
    return 'yes'
  })
}

export interface ReceivedLinkFile {
  mediaId: string
  name: string
  /** files arrived from the link, this one included */
  received: number
  maxFiles: number
}

/**
 * One file sent to a link's address: from the page (its name in the request) or with the `PUT`
 * of a declared file (its name, type and size declared before; single-use, even if refused).
 * Unknown, expired, full and lost links answer the same NOT_FOUND.
 */
export async function receiveUploadLinkFile(
  deps: ImportDeps & { tokens: Pick<TokenService, 'hash'>; rateLimiter: RateLimiter },
  token: string,
  input: {
    /** the page's name for the file; ignored for a `PUT`, which declared it */
    name: string | null
    contentLength: number | null
    body: AsyncIterable<Uint8Array>
    /**
     * When the file started arriving, for a file sent in pieces: the link must have been open
     * then, as for a single request (a long file is not lost to the link's last minute).
     */
    startedAt?: Date
  },
): Promise<ReceivedLinkFile> {
  const location = await linkOfToken(deps, token)
  if (!location) throw linkGone()
  const { organizationId } = location
  const now = input.startedAt ?? deps.clock.now()
  const opened = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const link = await tx.uploadLinks.find(organizationId, location.id, { forUpdate: true })
    if (!link || link.kind === 'url' || uploadLinkState(link, now) !== 'open') return null
    // a `PUT` is one request: taken now, so a second one finds it used
    if (link.kind === 'put' && !(await tx.uploadLinks.claim(organizationId, link.id, now)))
      return null
    const actor = await linkActor(tx, link, deps.clock.now())
    return { link, actor }
  })
  if (!opened) throw linkGone()
  const { link, actor } = opened
  const declared = link.kind === 'put' ? readDeclaredUpload(link.declared) : null
  const name = declared?.name ?? input.name ?? 'file'
  const refuse = async (error: unknown) => {
    const code = failureCode(error)
    if (code !== null)
      await deps.uow.run({ organizationId, userId: null }, (tx) =>
        tx.uploadLinks.recordFailure(organizationId, link.id, failure(name, code, now), {
          used: link.kind === 'put',
          at: now,
        }),
      )
    throw error
  }
  if (!actor) return refuse(linkGone())
  if (link.kind === 'put' && !declared) return refuse(linkGone())
  // a page's files count in its connection's limit one by one, as a `PUT` did when it was made
  if (link.kind === 'page' && link.connectionId !== null) {
    const hit = await deps.rateLimiter.hit(
      `mcp:${link.connectionId}:files`,
      AGENT_FILE_LIMIT.limit,
      AGENT_FILE_LIMIT.windowMs,
    )
    if (!hit.allowed)
      return refuse(
        new DomainError('RATE_LIMITED', 'Troppi file in poco tempo: riprova tra qualche minuto.', {
          retryAfterSeconds: Math.max(1, Math.ceil(hit.retryAfterMs / 1000)),
        }),
      )
  }
  if (declared && input.contentLength !== null && input.contentLength !== declared.sizeBytes)
    return refuse(
      new DomainError('VALIDATION', 'Il file non ha il peso dichiarato', {
        field: 'Content-Length',
        declared: declared.sizeBytes,
      }),
    )
  let received = 0
  try {
    const mediaId = await importIntoLibrary(deps, actor, {
      workspaceId: link.workspaceId,
      folderId: link.folderId,
      name,
      body: input.body,
      expectedBytes: declared?.sizeBytes ?? input.contentLength,
      exact: declared !== null,
      fromClientLink: isPanelLink(link),
      beforeCreate: async (tx, id) => {
        // one file at a time per link: the 21st of a page is refused, never kept
        const locked = await tx.uploadLinks.find(organizationId, link.id, { forUpdate: true })
        // open when the file started: a long one is not lost to the link's last minute
        const stillOpen =
          locked !== null &&
          locked.expiresAt > now &&
          locked.mediaIds.length < locked.maxFiles &&
          (link.kind === 'put' || locked.usedAt === null)
        // and the person, the agency's agents and the connection as they are now
        if (!stillOpen || !(await linkActor(tx, locked, deps.clock.now()))) throw linkGone()
        await tx.uploadLinks.recordArrival(organizationId, link.id, id, { used: false })
        received = locked.mediaIds.length + 1
      },
    })
    return { mediaId, name, received, maxFiles: link.maxFiles }
  } catch (error) {
    return refuse(error)
  }
}

/**
 * The worker's download from an address (job `media.import_url`): once per link, as its person
 * now is, with the limits of §8.6. A refusal is written on the link for the agent to read; the job
 * itself never fails for it, so it is not retried against an address that already said no.
 */
export async function runUrlImport(
  deps: ImportDeps & { downloader: UrlDownloader },
  job: MediaImportUrlJob,
): Promise<'imported' | 'refused' | 'skipped'> {
  const { organizationId, linkId } = job
  const now = deps.clock.now()
  const opened = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const link = await tx.uploadLinks.find(organizationId, linkId, { forUpdate: true })
    if (link?.kind !== 'url' || uploadLinkState(link, now) !== 'open') return null
    if (!(await tx.uploadLinks.claim(organizationId, link.id, now))) return null
    return { link, actor: await linkActor(tx, link, deps.clock.now()) }
  })
  if (!opened) return 'skipped'
  const { link, actor } = opened
  const declaredName = (link.declared as { name?: unknown } | null)?.name
  let name = typeof declaredName === 'string' ? declaredName : null
  let host = 'indirizzo'
  let file: DownloadedFile | null = null
  try {
    if (!actor) throw linkGone()
    const highest = Math.max(deps.limits.maxImageBytes, deps.limits.maxVideoBytes)
    file = await deps.downloader.open(job.url, {
      maxBytes: highest,
      timeoutMs: URL_IMPORT_TIMEOUT_MS,
    })
    host = file.host
    name ??= fittedName(file.fileName ?? '') || `${file.host}.file`
    const mediaId = await importIntoLibrary(deps, actor, {
      workspaceId: link.workspaceId,
      folderId: link.folderId,
      name,
      body: file.body,
      expectedBytes: file.contentLength,
      exact: false,
      beforeCreate: async (tx, id) => {
        // the person, the agency's agents and the connection as they are after the download
        if (!(await linkActor(tx, link, deps.clock.now()))) throw linkGone()
        await tx.uploadLinks.recordArrival(organizationId, link.id, id, { used: true })
      },
    })
    deps.logger.info({ organizationId, linkId, mediaId, host }, 'media imported from an address')
    return 'imported'
  } catch (error) {
    const code = failureCode(error)
    // never the address in the log: it may carry a token (ChatGPT's, a shared link's)
    if (code === null)
      deps.logger.error({ err: error, organizationId, linkId }, 'media import failed')
    else deps.logger.info({ organizationId, linkId, code, host }, 'media import refused')
    await deps.uow.run({ organizationId, userId: null }, (tx) =>
      tx.uploadLinks.recordFailure(
        organizationId,
        link.id,
        failure(name ?? host, code ?? 'DOWNLOAD_FAILED', deps.clock.now()),
        { used: true, at: now },
      ),
    )
    return 'refused'
  } finally {
    // a refusal before or while reading leaves no connection open until the timer
    file?.close()
  }
}
