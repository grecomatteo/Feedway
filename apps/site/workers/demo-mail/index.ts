// The feedway-demo-mail Worker (shared/demo-mailer.ts): reached only through the service binding
// of the Pages project, it sends the «Richiedi una demo» email with Email Routing.
// @ts-expect-error: module provided by the Workers runtime
import { EmailMessage as UntypedEmailMessage } from 'cloudflare:email'
import { handleMailer, type MailerEnv } from '../../shared/demo-mailer.ts'

// The runtime class, typed by hand: (from, to, raw RFC 5322 message).
const EmailMessage = UntypedEmailMessage as new (from: string, to: string, raw: string) => unknown

export default {
  fetch(request: Request, env: MailerEnv): Promise<Response> {
    return handleMailer(
      request,
      env,
      (from, to, raw) => new EmailMessage(from, to, raw),
      new Date(),
    )
  },
}
