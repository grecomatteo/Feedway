/**
 * The logo travels inside each message: the mailer attaches it under this Content-ID to any
 * message whose HTML shows it. The panel is often reachable only on a private network, where
 * mail clients cannot fetch an image.
 */
export const EMAIL_LOGO_CID = 'logo@feedway'

/** The agency's logo on its own emails (plan 10, choice 9), attached as the Feedway one. */
export const AGENCY_LOGO_CID = 'agency-logo@feedway'

/** An image inside the message, shown by its Content-ID: only PNG, the one format mail reads. */
export interface MailImage {
  cid: string
  content: Buffer
}

export interface MailMessage {
  to: string
  subject: string
  text: string
  html: string
  /** A single plain address for replies (an invite: whoever invites). */
  replyTo?: string
  /**
   * The name shown beside the platform's address («Agenzia Rossi tramite Feedway», D-149 point
   * 6); unset: the product's name. Never an address: the sender stays the platform's.
   */
  senderName?: string
  /** Images besides Feedway's logo, attached when the HTML shows them (the agency's logo). */
  images?: readonly MailImage[]
}

/**
 * Outgoing email, always with the platform's SMTP and in the product's name (ADR 017): agencies
 * configure nothing. In production the settings are read at every send; without them the
 * message is dropped and the answer is `not_configured`.
 */
export interface Mailer {
  isConfigured(): Promise<boolean>
  send(message: MailMessage): Promise<'sent' | 'not_configured'>
}

/** Why an email did not leave, as the adapter classifies it (ADR 017). */
export const MAIL_FAILURE_KINDS = [
  /** The settings cannot be used as they are (host, port, sender, recipient). */
  'invalid_config',
  /** The host resolves to an address we never connect to (loopback, private networks...). */
  'blocked_destination',
  'dns',
  'timeout',
  /** No TLS, or a certificate that does not verify. */
  'tls',
  'auth',
  'connection',
  /** The server answered but refused the sender, the recipient or the message. */
  'rejected',
] as const
export type MailFailureKind = (typeof MAIL_FAILURE_KINDS)[number]

/**
 * A failed send, classified. The message never holds the username, the password, the recipient
 * or the body: only the kind and, when the server answered, its reply already cleaned.
 */
export class MailSendError extends Error {
  readonly kind: MailFailureKind
  /** The server's reply, on one line, at most 200 characters, credentials and addresses removed. */
  readonly response: string | undefined

  constructor(kind: MailFailureKind, response?: string, prefix = 'mail') {
    super(response === undefined ? `${prefix} ${kind}` : `${prefix} ${kind}: ${response}`)
    this.name = 'MailSendError'
    this.kind = kind
    this.response = response
  }
}
