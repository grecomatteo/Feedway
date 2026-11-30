import {
  BRAND_ON_COLORS,
  DEFAULT_BRAND_COLOR,
  normalizeEmailFooter,
  onColorFor,
  parseBrandColor,
  type BrandOnColor,
  type OrgActor,
} from '@app/domain'
import type { AgencyEmailOf } from '../mail/index.js'
import type { AuthSessionInfo } from '../ports/auth.js'
import { AGENCY_LOGO_CID } from '../ports/mailer.js'
import type { Logger } from '../ports/logger.js'
import type { Translate } from '../ports/translator.js'
import type { AvatarProcessor } from '../ports/avatar-processor.js'
import type { Clock } from '../ports/clock.js'
import type { Storage } from '../ports/storage.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { auditOrigin, type RequestContext } from '../request-context.js'
import { assertCanChange, emailLogoFileOf, fileOf, lockForChange, readAll } from './logo.js'

export interface BrandingDeps {
  uow: UnitOfWork
  clock: Clock
}

/**
 * The agency's look for what it sends out: the emails of the agency, the client's link and the
 * print (plan 10, P7). Never the panel's colours: there each person keeps their theme (D-22).
 */
export interface AgencyBranding {
  /** `org/<id>/logo/<hash>`, or null: the agency's name stands in */
  logoKey: string | null
  /** What the Owner chose; null: Feedway's orange */
  primaryColor: string | null
  /** The colour to paint with, chosen or the default, and its text */
  color: { background: string; text: string; on: BrandOnColor }
  /** Plain text: escape it wherever it goes */
  emailFooter: string | null
}

/** The look of the agency the transaction is scoped to, with Feedway's orange as default. */
export async function getBranding(tx: Tx, organizationId: string): Promise<AgencyBranding> {
  const stored = await tx.branding.read(organizationId)
  const background = stored.primaryColor ?? DEFAULT_BRAND_COLOR
  // the stored text is the server's own (CHECK in 0036); the default's is computed
  const on = stored.primaryColor !== null && stored.onPrimary ? stored.onPrimary : 'dark'
  return {
    logoKey: stored.logoKey,
    primaryColor: stored.primaryColor,
    color: { background, text: BRAND_ON_COLORS[on], on },
    emailFooter: stored.emailFooter,
  }
}

/** For any active member of the agency (the actor is one): the panel shows what goes out. */
export async function readBranding(
  deps: Pick<BrandingDeps, 'uow'>,
  actor: OrgActor,
): Promise<AgencyBranding> {
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, (tx) =>
    getBranding(tx, organizationId),
  )
}

export interface BrandingInput {
  /** `#rrggbb` (or `rrggbb`, `#rgb`); null: back to Feedway's orange; missing: unchanged */
  primaryColor?: string | null
  /** Plain text up to 300 characters; null or blank: none; missing: unchanged */
  emailFooter?: string | null
}

/**
 * The Owner changes the colour and the footer of the emails, with a recent reauth, in an active
 * agency. A colour neither white nor charcoal text reads well on is refused here, whatever the
 * panel let through. Only a real change goes to the activity log.
 */
export async function updateBranding(
  deps: BrandingDeps,
  actor: OrgActor,
  session: AuthSessionInfo,
  input: BrandingInput,
  request: RequestContext,
): Promise<void> {
  assertCanChange(deps, actor, session)
  const color =
    input.primaryColor === undefined || input.primaryColor === null
      ? input.primaryColor
      : parseBrandColor(input.primaryColor)
  const onPrimary = color ? onColorFor(color) : null
  const footer =
    input.emailFooter === undefined ? undefined : normalizeEmailFooter(input.emailFooter)
  const { organizationId } = actor
  await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    await lockForChange(tx, actor)
    const current = await tx.branding.read(organizationId)
    const next = {
      primaryColor: color === undefined ? current.primaryColor : color,
      onPrimary: color === undefined ? current.onPrimary : onPrimary,
      emailFooter: footer === undefined ? current.emailFooter : footer,
    }
    const fields: string[] = []
    if (next.primaryColor !== current.primaryColor) fields.push('primaryColor')
    if (next.emailFooter !== current.emailFooter) fields.push('emailFooter')
    if (fields.length === 0) return
    await tx.branding.setLook(organizationId, { ...next, updatedBy: actor.userId })
    await tx.audit.record({
      organizationId,
      actorId: actor.userId,
      ...auditOrigin(request),
      action: 'organization.branding_changed',
      entity: 'organization',
      entityId: organizationId,
      workspaceId: null,
      // the names only: the footer is the agency's text, the log keeps no copy of it
      data: { fields },
    })
  })
}

/**
 * The agency's logo as a 256 px PNG for an email; null without a logo. A logo uploaded before
 * the PNG copy existed gets it now, kept for the next emails (plan 10, choice 9). Outside the
 * row lock: a removal racing this first copy may leave a few kilobytes behind in the agency's
 * own logo folder, never a file anyone reads.
 */
export async function emailLogoFor(
  deps: { storage: Storage; images: Pick<AvatarProcessor, 'toPng'> },
  logoKey: string | null,
): Promise<Buffer | null> {
  if (logoKey === null) return null
  const png = await deps.storage.get(emailLogoFileOf(logoKey))
  if (png) return readAll(png)
  const webp = await deps.storage.get(fileOf(logoKey, 256))
  if (!webp) return null
  const made = await deps.images.toPng(await readAll(webp))
  await deps.storage.put(emailLogoFileOf(logoKey), made, { contentType: 'image/png' })
  return made
}

/**
 * The agency's look for its emails: its logo as an attached PNG (or its name), its colour, its
 * footer and «Inviato con Feedway»; null for an agency gone or suspended. A logo that cannot be
 * read leaves the name, with a warning: the email still leaves.
 */
export function agencyEmailOf(deps: {
  uow: UnitOfWork
  storage: Storage
  images: Pick<AvatarProcessor, 'toPng'>
  t: Translate
  productName: string
  logger: Pick<Logger, 'warn'>
}): AgencyEmailOf {
  return async (organizationId) => {
    const found = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
      const organization = await tx.organizations.findById(organizationId)
      // a suspended agency's emails (if any still leave) are Feedway's
      if (organization?.status !== 'active') return null
      return { name: organization.name, branding: await getBranding(tx, organizationId) }
    })
    if (!found) return null
    const { name, branding } = found
    const logo = await emailLogoFor(deps, branding.logoKey).catch((error: unknown) => {
      deps.logger.warn(
        { organizationId, failure: error instanceof Error ? error.name : typeof error },
        'agency logo left out of an email',
      )
      return null
    })
    return {
      brand: {
        name,
        logoUrl: logo ? `cid:${AGENCY_LOGO_CID}` : null,
        color: { background: branding.color.background, text: branding.color.text },
        footer: branding.emailFooter,
        sentWith: deps.t('email.layout.sentWith', { product: deps.productName }),
      },
      images: logo ? [{ cid: AGENCY_LOGO_CID, content: logo }] : [],
    }
  }
}
