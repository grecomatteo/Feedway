import { DomainError, MEDIA_KINDS, MEDIA_STATUSES, UPLOAD_PAGE_MAX_FILES } from '@app/domain'
import { z } from 'zod'
import { defineMcpTool, type AgentCall, type McpImage, type McpServices } from '../mcp-tool.js'
import { idInput, momentOf, momentSchema, panelLink, personText } from '../mcp-output.js'
import { listWorkspaces } from '../workspaces/index.js'
import { createFolder, listFolders } from './folders.js'
import { getMedia, listMedia, type MediaDto } from './library.js'
import { readThumbnail } from './view-thumbnails.js'
import {
  createUploadLink,
  getUploadLinkStatus,
  importMediaFromUrl,
  AGENT_FILE_LIMIT,
  type UploadLinkStatus,
} from './upload-links.js'

export { AGENT_FILE_LIMIT }

// The library and the files for an agent (spec agenti e MCP §6.3, plan 10 Task M5): the same use
// cases as the panel's library. Files arrive three ways, by what the chat can do: a page the
// person opens (Claude), a `PUT` of a declared file (Claude Code), a download the worker makes
// (ChatGPT's attachments, Drive, Dropbox).

/** How long a tool that asked for a download waits for it before answering «in arrivo». */
const IMPORT_WAIT_MS = 20_000
const POLL_MS = 1000
/** `wait_for_media`: at most a minute (§6.3). */
const WAIT_MAX_SECONDS = 60
/** The thumbnail the model sees: a small copy, never more than this. */
const THUMBNAIL_MAX_BYTES = 512 * 1024

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What a refusal means for the agent, by Feedway's code. */
const FAILURE_TEXT: Readonly<Record<string, string>> = {
  UNSUPPORTED_FILE_TYPE: 'Non è una foto o un video che Feedway accetta (JPEG, PNG, HEIC, MP4…).',
  FILE_TOO_LARGE: 'Il file pesa più di quanto Feedway accetta.',
  LIMIT_REACHED: 'L’agenzia o il cliente hanno finito lo spazio per i file.',
  VALIDATION: 'Il file non è arrivato com’era stato dichiarato.',
  NOT_FOUND: 'La persona non può più caricare file in questo cliente.',
  URL_NOT_ALLOWED: 'Si scarica solo da indirizzi https, senza nome utente, password o porta.',
  ADDRESS_NOT_ALLOWED: 'L’indirizzo porta a una rete privata: Feedway non lo scarica.',
  TOO_MANY_REDIRECTS: 'L’indirizzo rimanda a troppi altri indirizzi.',
  DOWNLOAD_TIMEOUT: 'Lo scaricamento ha impiegato troppo tempo.',
  DOWNLOAD_FAILED:
    'L’indirizzo non ha dato il file (errore o pagina che chiede di accedere): serve un link diretto e pubblico.',
}
const failureText = (code: string) => FAILURE_TEXT[code] ?? 'Il file non è stato caricato.'

const mediaSchema = z.strictObject({
  mediaId: z.string(),
  clientId: z.string(),
  name: personText(),
  kind: z.enum(MEDIA_KINDS),
  /** processing: the worker is making its copies; ready: usable in a post */
  status: z.enum(MEDIA_STATUSES),
  mime: z.string(),
  sizeBytes: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  durationSeconds: z.number().nullable(),
  folderId: z.string().nullable(),
  tags: z.array(personText()),
  uploadedAt: momentSchema,
  /** the post that uses it, if any */
  usedIn: z.strictObject({ postId: z.string(), status: z.string(), count: z.number() }).nullable(),
  /** why the worker could not use it */
  failure: z.string().nullable(),
  panelUrl: z.string(),
})

const failureSchema = z.strictObject({
  name: personText(),
  code: z.string(),
  message: z.string(),
})

async function clientsOf(services: McpServices, call: AgentCall) {
  return new Map((await listWorkspaces(services, call.actor)).map((w) => [w.id, w]))
}

function mediaOut(
  services: McpServices,
  call: AgentCall,
  slugs: ReadonlyMap<string, { slug: string }>,
  m: MediaDto,
) {
  return {
    mediaId: m.id,
    clientId: m.workspaceId,
    name: m.originalName,
    kind: m.kind,
    status: m.status,
    mime: m.mime,
    sizeBytes: m.sizeBytes,
    width: m.width,
    height: m.height,
    durationSeconds: m.durationMs === null ? null : Math.round(m.durationMs / 100) / 10,
    folderId: m.folderId,
    tags: m.tags,
    uploadedAt: momentOf(m.createdAt, call.organization.timeZone),
    usedIn: m.usedIn && { postId: m.usedIn.postId, status: m.usedIn.status, count: m.usedIn.count },
    failure: m.failure?.code ?? null,
    panelUrl: panelLink(services, call, `spazi/${slugs.get(m.workspaceId)?.slug ?? ''}/libreria`),
  }
}

async function limitFiles(services: McpServices, call: AgentCall, files = 1) {
  let hit = { allowed: true, retryAfterMs: 0 }
  for (let i = 0; i < files && hit.allowed; i++)
    hit = await services.rateLimiter.hit(
      `mcp:${call.connection.id}:files`,
      AGENT_FILE_LIMIT.limit,
      AGENT_FILE_LIMIT.windowMs,
    )
  if (!hit.allowed)
    throw new DomainError(
      'RATE_LIMITED',
      'Troppi file da questo collegamento: al massimo 30 ogni 10 minuti.',
      { retryAfterSeconds: Math.max(1, Math.ceil(hit.retryAfterMs / 1000)) },
    )
}

const agentOf = (call: AgentCall) => ({
  connectionId: call.connection.id,
  clientName: call.connection.clientName,
})

const uploadDeps = (services: McpServices) => ({
  uow: services.uow,
  clock: services.clock,
  ids: services.ids,
  tokens: services.tokens,
  queue: services.queue,
  publicUrl: services.publicUrl,
  limits: services.mediaLimits,
})

/** Where a link of one file is: arrived, refused, still coming or expired. */
function oneFileStatus(status: UploadLinkStatus): 'arrived' | 'failed' | 'pending' | 'expired' {
  if (status.media.length > 0) return 'arrived'
  if (status.failures.length > 0) return 'failed'
  if (status.state === 'expired') return 'expired'
  return 'pending'
}

const linkStatusSchema = z.strictObject({
  linkId: z.string(),
  clientId: z.string(),
  kind: z.enum(['page', 'put', 'url']),
  /**
   * page: open (takes files), full, expired. put and url: pending (not arrived yet), arrived,
   * failed, expired.
   */
  status: z.enum(['open', 'full', 'expired', 'pending', 'arrived', 'failed']),
  expiresAt: momentSchema,
  maxFiles: z.number(),
  files: z.array(mediaSchema),
  failures: z.array(failureSchema),
})

function linkStatusOut(
  services: McpServices,
  call: AgentCall,
  slugs: ReadonlyMap<string, { slug: string }>,
  status: UploadLinkStatus,
) {
  return {
    linkId: status.linkId,
    clientId: status.workspaceId,
    kind: status.kind,
    status: status.kind === 'page' ? status.state : oneFileStatus(status),
    expiresAt: momentOf(status.expiresAt, call.organization.timeZone),
    maxFiles: status.maxFiles,
    files: status.media.map((m) => mediaOut(services, call, slugs, m)),
    failures: status.failures.map((f) => ({
      name: f.name,
      code: f.code,
      message: failureText(f.code),
    })),
  }
}

/** Follows a download for a while: most files arrive in seconds. */
async function waitForLink(services: McpServices, call: AgentCall, linkId: string) {
  const until = services.clock.now().getTime() + IMPORT_WAIT_MS
  for (;;) {
    const status = await getUploadLinkStatus(services, call.actor, { linkId })
    if (oneFileStatus(status) !== 'pending' || services.clock.now().getTime() >= until)
      return status
    await sleep(POLL_MS)
  }
}

export const searchMediaTool = defineMcpTool({
  name: 'search_media',
  title: 'Cerca nella libreria',
  description: [
    'I file della libreria di un cliente, dal più recente: per nome, tipo (image o video),',
    'cartella (folderId o "none"), etichetta e uso (unused: mai usati in un post; scheduled;',
    'draft). Usalo per scegliere le foto di un post. Con nextCursor ottieni la pagina dopo.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    name: z.string().max(100).optional(),
    kind: z.enum(MEDIA_KINDS).optional(),
    folderId: z.string().max(64).optional().describe('L’id di una cartella, oppure "none".'),
    tag: z.string().max(50).optional(),
    use: z.enum(['any', 'scheduled', 'draft', 'unused']).optional(),
    cursor: z.string().max(64).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  output: z.strictObject({ files: z.array(mediaSchema), nextCursor: z.string().nullable() }),
  async run({ call, services }, input) {
    const page = await listMedia(services, call.actor, {
      workspaceId: input.clientId,
      limit: input.limit ?? 20,
      ...(input.cursor === undefined ? {} : { before: input.cursor }),
      filter: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.folderId === undefined ? {} : { folder: input.folderId }),
        ...(input.tag === undefined ? {} : { tag: input.tag }),
        ...(input.use === undefined ? {} : { use: input.use }),
      },
    })
    const slugs = await clientsOf(services, call)
    return {
      files: page.items.map((m) => mediaOut(services, call, slugs, m)),
      nextCursor: page.next,
    }
  },
})

async function thumbnailOf(
  services: McpServices,
  call: AgentCall,
  clientId: string,
  mediaId: string,
): Promise<McpImage[]> {
  const thumbnail = await readThumbnail(
    services,
    call.actor,
    clientId,
    mediaId,
    THUMBNAIL_MAX_BYTES,
  )
  return thumbnail === null
    ? []
    : [{ data: Buffer.from(thumbnail.bytes).toString('base64'), mimeType: thumbnail.mimeType }]
}

export const getMediaTool = defineMcpTool({
  name: 'get_media',
  title: 'Un file della libreria',
  description: [
    'Un file della libreria: tipo, misure, durata, stato (processing: Feedway lo sta ancora',
    'preparando; ready: si può usare in un post; failed: non si può usare, con il motivo), dove',
    'è usato, e la miniatura come immagine, così la vedi.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente'), mediaId: idInput('del file') }),
  output: z.strictObject({ file: mediaSchema }),
  async run({ call, services }, input) {
    const media = await getMedia(services, call.actor, {
      workspaceId: input.clientId,
      mediaId: input.mediaId,
    })
    return { file: mediaOut(services, call, await clientsOf(services, call), media) }
  },
  images: ({ call, services }, output) =>
    thumbnailOf(services, call, output.file.clientId, output.file.mediaId).catch(() => []),
})

export const waitForMediaTool = defineMcpTool({
  name: 'wait_for_media',
  title: 'Aspetta che i file siano pronti',
  description: [
    'Aspetta fino a timeoutSeconds (al massimo 60) che i file indicati finiscano di essere',
    'preparati (i video possono richiedere minuti) e dice lo stato di ognuno. Se allReady è',
    'false, richiamalo più tardi o prosegui con quelli pronti.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    mediaIds: z.array(idInput('del file')).min(1).max(20),
    timeoutSeconds: z.number().int().min(0).max(WAIT_MAX_SECONDS).optional(),
  }),
  output: z.strictObject({
    files: z.array(mediaSchema),
    allReady: z.boolean(),
    stillProcessing: z.number(),
  }),
  async run({ call, services }, input) {
    const until = services.clock.now().getTime() + (input.timeoutSeconds ?? 30) * 1000
    const ids = [...new Set(input.mediaIds)]
    for (;;) {
      const files: MediaDto[] = []
      for (const mediaId of ids)
        files.push(await getMedia(services, call.actor, { workspaceId: input.clientId, mediaId }))
      const processing = files.filter((f) => f.status === 'processing' || f.status === 'uploading')
      if (processing.length === 0 || services.clock.now().getTime() >= until) {
        const slugs = await clientsOf(services, call)
        return {
          files: files.map((m) => mediaOut(services, call, slugs, m)),
          allReady: files.every((f) => f.status === 'ready'),
          stillProcessing: processing.length,
        }
      }
      await sleep(2000)
    }
  },
})

export const listFoldersTool = defineMcpTool({
  name: 'list_folders',
  title: 'Cartelle della libreria',
  description: 'Le cartelle della libreria di un cliente, con quanti file ha ognuna.',
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ clientId: idInput('del cliente') }),
  output: z.strictObject({
    folders: z.array(
      z.strictObject({
        folderId: z.string(),
        name: personText(),
        parentId: z.string().nullable(),
        fileCount: z.number(),
      }),
    ),
  }),
  async run({ call, services }, input) {
    const { items } = await listFolders(services, call.actor, { workspaceId: input.clientId })
    return {
      folders: items.map((f) => ({
        folderId: f.id,
        name: f.name,
        parentId: f.parentId,
        fileCount: f.fileCount,
      })),
    }
  },
})

export const createFolderTool = defineMcpTool({
  name: 'create_folder',
  title: 'Crea una cartella',
  description: 'Crea una cartella nella libreria di un cliente (dentro parentId, se lo dai).',
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: false },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    name: z.string().min(1).max(80),
    parentId: idInput('della cartella che la contiene').optional(),
  }),
  output: z.strictObject({ folderId: z.string(), name: personText() }),
  async run({ call, services }, input) {
    const folder = await createFolder(services, call.actor, {
      workspaceId: input.clientId,
      name: input.name,
      parentId: input.parentId ?? null,
    })
    return { folderId: folder.id, name: folder.name }
  },
})

const linkOutput = z.strictObject({
  linkId: z.string(),
  url: z.string(),
  expiresAt: momentSchema,
  maxFiles: z.number(),
})

export const createUploadLinkTool = defineMcpTool({
  name: 'create_upload_link',
  title: 'Link per caricare foto',
  description: [
    'Crea un link di caricamento per la libreria di un cliente (e una cartella, se la dai),',
    `valido 30 minuti, per fino a ${String(UPLOAD_PAGE_MAX_FILES)} foto o video. Dai il link`,
    'alla persona: lo apre dal telefono o dal computer e sceglie i file. Poi segui con',
    'get_upload_link_status cosa è arrivato. È il modo per avere le foto quando la chat non',
    'passa gli allegati a Feedway.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: false },
  secretAnswer: true,
  input: z.strictObject({
    clientId: idInput('del cliente'),
    folderId: idInput('della cartella').optional(),
  }),
  output: linkOutput,
  view: {
    app: 'upload',
    async data({ call, services }, _out, input) {
      const client = (await listWorkspaces(services, call.actor)).find(
        (w) => w.id === input.clientId,
      )
      return { client: { id: input.clientId, name: client?.name ?? '' } }
    },
  },
  async run({ call, services }, input) {
    await limitFiles(services, call)
    const link = await createUploadLink(uploadDeps(services), call.actor, {
      workspaceId: input.clientId,
      folderId: input.folderId ?? null,
      kind: 'page',
      agent: agentOf(call),
    })
    return {
      linkId: link.linkId,
      url: link.url,
      expiresAt: momentOf(link.expiresAt, call.organization.timeZone),
      maxFiles: link.maxFiles,
    }
  },
})

/** Above this a file goes in pieces: Cloudflare refuses a request above 100 MB (ADR 029). */
const ONE_REQUEST_MAX_BYTES = 90_000_000
/** The pieces the command sends: the size the upload page sends too. */
const PIECE_BYTES = 16 * 1024 * 1024

/**
 * The command that sends the file: one `PUT`, or above 90 MB a loop of `PUT`s of 16 MiB with
 * `Content-Range`, each piece read by `dd` (POSIX sh, Linux and macOS). It stops at the first
 * piece refused; the last answer has the mediaId.
 */
export function uploadCommand(url: string, sizeBytes: number): string {
  if (sizeBytes <= ONE_REQUEST_MAX_BYTES) return `curl -sS -T <file> "${url}"`
  return [
    `f=<file>; s=${String(sizeBytes)}; p=${String(PIECE_BYTES)}; i=0; u=feedway-$$-$(date +%s);`,
    'while [ $((i*p)) -lt $s ]; do o=$((i*p)); e=$((o+p)); [ $e -gt $s ] && e=$s;',
    'dd if="$f" bs=$p skip=$i count=1 2>/dev/null |',
    'curl -sS --fail-with-body -X PUT -H "Content-Type: application/octet-stream" -H "X-Upload-Id: $u"',
    `-H "Content-Range: bytes $o-$((e-1))/$s" --data-binary @- "${url}" || break;`,
    'echo; i=$((i+1)); done',
  ].join(' ')
}

export const createUploadUrlTool = defineMcpTool({
  name: 'create_upload_url',
  title: 'Indirizzo per caricare un file',
  description: [
    'Per un agente che ha il file sul disco (Claude Code): dichiara nome, tipo e peso esatto in',
    'byte del file e ricevi un indirizzo valido 15 minuti. Carica con il comando restituito',
    '(`curl -T <file> "<url>"`; oltre 90 MB il comando manda il file a pezzi): l\'ultima',
    'risposta ha il mediaId. Il file deve avere il peso dichiarato. Un indirizzo per file.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: false },
  secretAnswer: true,
  input: z.strictObject({
    clientId: idInput('del cliente'),
    folderId: idInput('della cartella').optional(),
    name: z.string().min(1).max(255),
    type: z
      .string()
      .max(100)
      .describe(
        'Il tipo MIME: image/jpeg, image/png, image/heic, image/webp, video/mp4, video/quicktime.',
      ),
    sizeBytes: z.number().int().min(1),
  }),
  output: linkOutput.extend({ method: z.literal('PUT'), command: z.string() }),
  async run({ call, services }, input) {
    await limitFiles(services, call)
    const link = await createUploadLink(uploadDeps(services), call.actor, {
      workspaceId: input.clientId,
      folderId: input.folderId ?? null,
      kind: 'put',
      declared: { name: input.name, type: input.type, sizeBytes: input.sizeBytes },
      agent: agentOf(call),
    })
    return {
      linkId: link.linkId,
      url: link.url,
      method: 'PUT' as const,
      command: uploadCommand(link.url, input.sizeBytes),
      expiresAt: momentOf(link.expiresAt, call.organization.timeZone),
      maxFiles: link.maxFiles,
    }
  },
})

export const getUploadLinkStatusTool = defineMcpTool({
  name: 'get_upload_link_status',
  title: 'Cosa è arrivato da un link',
  description: [
    'I file arrivati da un link di caricamento, da un indirizzo per PUT o da uno scaricamento',
    '(linkId da create_upload_link, create_upload_url, import_media_from_url o upload_media), e',
    'quelli rifiutati con il motivo. I file appena arrivati sono processing: usa wait_for_media.',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({ linkId: idInput('del link') }),
  output: linkStatusSchema,
  async run({ call, services }, input) {
    const status = await getUploadLinkStatus(services, call.actor, { linkId: input.linkId })
    return linkStatusOut(services, call, await clientsOf(services, call), status)
  },
})

async function importOne(
  services: McpServices,
  call: AgentCall,
  input: {
    clientId: string
    folderId?: string | undefined
    url: string
    name?: string | undefined
  },
) {
  const { linkId } = await importMediaFromUrl(uploadDeps(services), call.actor, {
    workspaceId: input.clientId,
    folderId: input.folderId ?? null,
    url: input.url,
    ...(input.name === undefined ? {} : { name: input.name }),
    agent: agentOf(call),
  })
  return linkId
}

export const importMediaFromUrlTool = defineMcpTool({
  name: 'import_media_from_url',
  title: 'Scarica un file da un indirizzo',
  description: [
    'Scarica una foto o un video da un indirizzo https pubblico (un link condiviso di Drive o',
    'Dropbox, un’immagine generata) nella libreria di un cliente. Aspetta qualche secondo: se',
    'status è pending, segui con get_upload_link_status. Una pagina che chiede di accedere non è',
    'un file: serve un link pubblico.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: false },
  input: z.strictObject({
    clientId: idInput('del cliente'),
    folderId: idInput('della cartella').optional(),
    url: z.string().min(8).max(4096),
    name: z.string().min(1).max(255).optional(),
  }),
  output: linkStatusSchema,
  async run({ call, services }, input) {
    await limitFiles(services, call)
    const linkId = await importOne(services, call, input)
    const status = await waitForLink(services, call, linkId)
    return linkStatusOut(services, call, await clientsOf(services, call), status)
  },
})

/** What ChatGPT passes for a file field (`openai/fileParams`). */
const chatFile = z
  .object({
    download_url: z.string().min(8).max(4096),
    file_id: z.string().max(200).optional(),
    mime_type: z.string().max(100).optional(),
    file_name: z.string().max(255).optional(),
  })
  .describe('Il file allegato alla chat, come lo passa ChatGPT.')

export const uploadMediaTool = defineMcpTool({
  name: 'upload_media',
  title: 'Carica un file allegato',
  description: [
    'Per ChatGPT: mette nella libreria di un cliente la foto o il video allegato alla chat',
    '(file). Un file per chiamata. Restituisce lo stato: se pending, segui con',
    'get_upload_link_status. Con Claude usa invece create_upload_link.',
  ].join(' '),
  scope: 'drafts',
  annotations: { readOnly: false, destructive: false, idempotent: false },
  fileParams: ['file'],
  input: z.strictObject({
    clientId: idInput('del cliente'),
    folderId: idInput('della cartella').optional(),
    file: chatFile,
  }),
  output: linkStatusSchema,
  async run({ call, services }, input) {
    await limitFiles(services, call)
    const name = input.file.file_name?.trim()
    const linkId = await importOne(services, call, {
      clientId: input.clientId,
      ...(input.folderId === undefined ? {} : { folderId: input.folderId }),
      url: input.file.download_url,
      ...(name ? { name } : {}),
    })
    const status = await waitForLink(services, call, linkId)
    return linkStatusOut(services, call, await clientsOf(services, call), status)
  },
})

export const mediaTools = [
  searchMediaTool,
  getMediaTool,
  waitForMediaTool,
  listFoldersTool,
  createFolderTool,
  createUploadLinkTool,
  createUploadUrlTool,
  getUploadLinkStatusTool,
  importMediaFromUrlTool,
  uploadMediaTool,
]
