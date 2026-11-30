import type { AgencyBranding } from '@app/application'
import type { Branding } from '@app/contracts'

/** The panel's view of the agency's look: never the storage key of the logo. */
export function brandingDto(branding: AgencyBranding): Branding {
  return {
    primaryColor: branding.primaryColor,
    color: branding.color.background,
    onColor: branding.color.on,
    emailFooter: branding.emailFooter,
  }
}
