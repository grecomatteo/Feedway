import { z } from 'zod'
import { Id, OrgSlug, Timestamp } from './common.js'
import { defineContract } from './define.js'

// The client's links (spec §11.10, plan 10 Task 4): who manages the client (`share_link.manage`)
// lists, creates, changes and revokes them. The token is in the answer of the creation only,
// inside `url`: afterwards the database has just its hash (Scelta 2).

const LinkOptions = z.object({
  caption: z.boolean(),
  previews: z.boolean(),
  published: z.boolean(),
  plan: z.boolean(),
  nextDays: z.union([z.literal(30), z.literal(60), z.literal(90)]).nullable(),
})

/** The options a request names; the others keep their value (the defaults for a new link). */
const LinkOptionsInput = z.strictObject({
  caption: z.boolean().optional(),
  previews: z.boolean().optional(),
  published: z.boolean().optional(),
  plan: z.boolean().optional(),
  nextDays: z.number().int().nullable().optional(),
})

export const ShareLinkDto = z.object({
  id: Id,
  workspaceId: Id,
  label: z.string(),
  options: LinkOptions,
  /** whether the link asks for a password */
  locked: z.boolean(),
  /** the last day the link opens, in the agency's zone */
  expiresOn: z.string().nullable(),
  expiresAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
  state: z.enum(['active', 'revoked', 'expired']),
  viewCount: z.number().int(),
  lastViewedAt: Timestamp.nullable(),
  createdAt: Timestamp,
})
export type ShareLinkDto = z.infer<typeof ShareLinkDto>

const WorkspaceParams = z.strictObject({ org: OrgSlug, id: Id })
const LinkParams = z.strictObject({ org: OrgSlug, id: Id, linkId: Id })

export const listShareLinksRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/workspaces/{id}/share-links',
  summary: 'I link del cliente, revocati e scaduti compresi, senza il token',
  request: { params: WorkspaceParams },
  response: z.object({ publicUrlConfigured: z.boolean(), items: z.array(ShareLinkDto) }),
  auth: 'session',
  scope: 'organization',
})

export const createShareLinkRoute = defineContract({
  method: 'POST',
  path: '/api/v1/orgs/{org}/workspaces/{id}/share-links',
  summary:
    'Crea un link per il cliente: l’indirizzo con il token si vede solo in questa risposta (al massimo 20 link attivi)',
  request: {
    params: WorkspaceParams,
    body: z.strictObject({
      label: z.string().max(400),
      options: LinkOptionsInput.optional(),
      password: z.string().max(1000).nullable().optional(),
      expiresOn: z.string().max(20).nullable().optional(),
    }),
  },
  response: ShareLinkDto.extend({ url: z.url() }),
  auth: 'session',
  scope: 'organization',
})

export const updateShareLinkRoute = defineContract({
  method: 'PATCH',
  path: '/api/v1/orgs/{org}/workspaces/{id}/share-links/{linkId}',
  summary:
    'Cambia nome, opzioni, scadenza o password di un link (password null la toglie; una nuova chiude le sessioni aperte)',
  request: {
    params: LinkParams,
    body: z.strictObject({
      label: z.string().max(400).optional(),
      options: LinkOptionsInput.optional(),
      password: z.string().max(1000).nullable().optional(),
      expiresOn: z.string().max(20).nullable().optional(),
    }),
  },
  response: ShareLinkDto,
  auth: 'session',
  scope: 'organization',
})

export const revokeShareLinkRoute = defineContract({
  method: 'DELETE',
  path: '/api/v1/orgs/{org}/workspaces/{id}/share-links/{linkId}',
  summary:
    'Revoca un link: la pagina, le immagini e i video non si aprono più dalla richiesta dopo',
  request: { params: LinkParams },
  response: ShareLinkDto,
  auth: 'session',
  scope: 'organization',
})

export const sharingRoutes = [
  listShareLinksRoute,
  createShareLinkRoute,
  updateShareLinkRoute,
  revokeShareLinkRoute,
] as const
