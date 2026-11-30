import { z } from 'zod'
import { defineContract } from './define.js'
import { OrgParams } from './common.js'

export const Branding = z.object({
  /** `#rrggbb`, what the Owner chose; null: Feedway's orange */
  primaryColor: z.string().nullable(),
  /** The colour the link, the print and the emails use, chosen or the default */
  color: z.string(),
  /** The text on `color`, computed by the server: white or charcoal */
  onColor: z.enum(['light', 'dark']),
  /** Plain text, up to 300 characters; null: none */
  emailFooter: z.string().nullable(),
})
export type Branding = z.infer<typeof Branding>

export const brandingRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/branding',
  summary: 'Il colore e il piè delle email dell’agenzia, per i suoi membri',
  request: { params: OrgParams },
  response: Branding,
  auth: 'session',
  scope: 'organization',
})

/** A key missing stays as it is; null goes back to the default (the orange, no footer). */
export const UpdateBrandingBody = z.strictObject({
  primaryColor: z.string().max(16).nullable().optional(),
  emailFooter: z.string().max(2000).nullable().optional(),
})

export const updateBrandingRoute = defineContract({
  method: 'PATCH',
  path: '/api/v1/orgs/{org}/branding',
  summary:
    'Cambia il colore e il piè delle email dell’agenzia (Owner, con riconferma); un colore poco leggibile è rifiutato',
  request: { params: OrgParams, body: UpdateBrandingBody },
  response: Branding,
  auth: 'session',
  scope: 'organization',
})

export const brandingRoutes = [brandingRoute, updateBrandingRoute] as const
