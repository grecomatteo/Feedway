import type { MailImage } from '../ports/mailer.js'
import type { EmailBrand } from './render-email.js'

/** What an agency's email carries of the agency: its look and the image it shows. */
export interface AgencyEmail {
  brand: EmailBrand
  images: readonly MailImage[]
}

/**
 * The look of an agency's emails (plan 10, choice 9), read outside any transaction just before
 * a send; null when the agency is gone. Built by `organizations` and handed to the senders, so
 * the modules that send (identity, notifications) need not know where the look is stored.
 */
export type AgencyEmailOf = (organizationId: string) => Promise<AgencyEmail | null>
