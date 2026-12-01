import {
  emailFrame,
  oneLine,
  renderEmail,
  type AgencyEmailOf,
  type EmailBlock,
  type EmailBrand,
} from '../mail/index.js'
import { MailSendError, type Mailer, type MailFailureKind } from '../ports/mailer.js'
import type { NotificationChannel, RenderedMessage } from '../ports/notification-channel.js'
import type { Translate } from '../ports/translator.js'

// The email of the notifications (§12.3, ADR 017): the platform's SMTP, the layout of every
// transactional email, the button to the page where it is dealt with, and the way to change the
// notifications. Without SMTP the delivery is `skipped` with the reason.

export interface EmailChannelDeps {
  mailer: Mailer
  t: Translate
  productName: string
  panelUrl: URL
  /** The agency's look on the emails of an agency (plan 10, choice 9); absent: Feedway's. */
  agencyEmail?: AgencyEmailOf
}

/** Failures that may pass on their own; the others need a person to change the settings. */
const TRANSIENT: ReadonlySet<MailFailureKind> = new Set(['dns', 'timeout', 'tls', 'connection'])

/**
 * «Agenzia · Cliente» under the title, only for what the email does not say already (pre-1.0
 * review: the names were read three times). The agency is dropped only where the head writes its
 * name (no logo: a logo may be a symbol alone); the client only where the title or a line names it.
 */
function contextNotSaid(
  t: Translate,
  message: RenderedMessage,
  brand: EmailBrand | undefined,
): string | null {
  const { context } = message
  if (!context || !brand) return context
  const agencyInHead = brand.logoUrl === null
  if (context === brand.name) return agencyInHead ? null : context
  const [prefix = ''] = t('notify.contextOf', { agency: brand.name, client: '\u0000' }).split(
    '\u0000',
  )
  if (!prefix || !context.startsWith(prefix)) return context
  const client = context.slice(prefix.length)
  const said = [message.title, ...message.lines].some((line) => namesIn(line, client))
  if (said) return agencyInHead ? null : brand.name
  return agencyInHead ? client : context
}

/** `name` as a word of `line`, not inside another word («Luce» is not in «Lucerna»). */
function namesIn(line: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(line)
}

export function notificationEmail(
  deps: Pick<EmailChannelDeps, 't' | 'productName' | 'panelUrl'>,
  message: RenderedMessage,
  brand?: EmailBrand,
): { subject: string; html: string; text: string } {
  const { t } = deps
  const blocks: EmailBlock[] = []
  const context = contextNotSaid(t, message, brand)
  if (context) blocks.push({ kind: 'paragraph', text: context, tone: 'muted' })
  // one line per notification, as a list: a paragraph with its line breaks
  const listed =
    message.more > 0
      ? [...message.lines, t('notify.more', { n: String(message.more) })]
      : message.lines
  if (listed.length > 0) blocks.push({ kind: 'paragraph', text: listed.join('\n') })
  // the digest: a bold heading per section and its lines below
  for (const section of message.sections ?? [])
    blocks.push({
      kind: 'list',
      title: section.title,
      items:
        section.more > 0
          ? [...section.lines, t('notify.more', { n: String(section.more) })]
          : section.lines,
    })
  if (message.link)
    blocks.push({
      kind: 'button',
      label: message.link.label,
      url: message.link.url,
      tone: 'primary',
    })
  blocks.push({
    kind: 'paragraph',
    text: t('notify.email.changeText', {
      url: new URL('account/notifiche', deps.panelUrl).toString(),
    }),
    tone: 'muted',
  })
  const frame = emailFrame(t, deps.productName)
  const { html, text } = renderEmail({
    ...frame,
    // the reason says these notifications are on: «only when your account needs it» is not so
    chrome: { ...frame.chrome, serviceNotice: null },
    preheader: message.lines[0] ?? message.sections?.[0]?.title ?? message.title,
    title: message.title,
    blocks,
    footerReason: t('notify.email.footer', { product: deps.productName }),
    ...(brand && { brand }),
  })
  return { subject: oneLine(message.title), html, text }
}

export function createEmailChannel(deps: EmailChannelDeps): NotificationChannel {
  return {
    name: 'email',
    unavailable: deps.t('notify.skipped.email'),
    async isAvailable(_tx, recipient) {
      return recipient.email !== '' && (await deps.mailer.isConfigured())
    },
    async send(recipient, message) {
      try {
        // the platform's notifications stay Feedway's; an agency's carry its look. A failed
        // read of it throws: the delivery is tried again, as for any database error
        const agency =
          recipient.organizationId !== null && deps.agencyEmail
            ? await deps.agencyEmail(recipient.organizationId)
            : null
        const sent = await deps.mailer.send({
          to: recipient.email,
          ...notificationEmail(deps, message, agency?.brand),
          ...(agency && agency.images.length > 0 && { images: agency.images }),
        })
        if (sent === 'not_configured')
          return { outcome: 'failed', error: deps.t('notify.skipped.email'), retry: false }
        return { outcome: 'sent' }
      } catch (error) {
        if (!(error instanceof MailSendError)) throw error
        return {
          outcome: 'failed',
          error: deps.t(`notify.errors.${error.kind}`),
          retry: TRANSIENT.has(error.kind),
        }
      }
    },
  }
}
