import { expect, test } from 'vitest'
import { MailSendError, type Mailer, type MailMessage } from '../ports/mailer.js'
import type { RenderedMessage } from '../ports/notification-channel.js'
import type { Tx } from '../ports/tx.js'
import { createEmailChannel, notificationEmail } from './email-channel.js'

// The key and its values, so the test sees what the channel asks for.
const t = (key: string, values: Readonly<Record<string, string>> = {}) =>
  Object.keys(values).length === 0 ? key : `${key} ${JSON.stringify(values)}`

const message: RenderedMessage = {
  level: 'error',
  title: '3 pubblicazioni non sono uscite',
  context: 'Agenzia Luce · Forno Luce',
  lines: ['Forno Luce · «Pane caldo»: un errore di Instagram'],
  more: 2,
  link: { label: 'Apri i post', url: 'https://pannello.example.test/luce/spazi/forno/post' },
}

const recipient = { userId: 'u', organizationId: 'o', email: 'ada@example.test', name: 'Ada' }
const tx = {} as Tx

function mailer(answer: () => Promise<'sent' | 'not_configured'>, configured = true) {
  const sent: MailMessage[] = []
  const m: Mailer = {
    isConfigured: () => Promise.resolve(configured),
    send: (msg) => {
      sent.push(msg)
      return answer()
    },
  }
  return { m, sent }
}

const channel = (m: Mailer) =>
  createEmailChannel({
    mailer: m,
    t,
    productName: 'Feedway',
    panelUrl: new URL('https://pannello.example.test/'),
  })

test('the email has the title as subject, the lines, «e altre N», the button and the way to change', async () => {
  const { m, sent } = mailer(() => Promise.resolve('sent'))
  const signal = new AbortController().signal
  expect(await channel(m).send(recipient, message, signal)).toEqual({ outcome: 'sent' })
  const [email] = sent
  expect(email?.to).toBe('ada@example.test')
  expect(email?.subject).toBe('3 pubblicazioni non sono uscite')
  expect(email?.text).toContain('Agenzia Luce · Forno Luce')
  expect(email?.text).toContain('Forno Luce · «Pane caldo»: un errore di Instagram')
  expect(email?.text).toContain('notify.more {"n":"2"}')
  expect(email?.text).toContain('https://pannello.example.test/luce/spazi/forno/post')
  expect(email?.text).toContain('https://pannello.example.test/account/notifiche')
  expect(email?.html).toContain('Apri i post')
})

test('without SMTP or an address the channel is not available', async () => {
  expect(
    await channel(mailer(() => Promise.resolve('sent'), false).m).isAvailable(tx, recipient),
  ).toBe(false)
  const ok = channel(mailer(() => Promise.resolve('sent')).m)
  expect(await ok.isAvailable(tx, recipient)).toBe(true)
  expect(await ok.isAvailable(tx, { ...recipient, email: '' })).toBe(false)
  expect(ok.unavailable).toBe('notify.skipped.email')
})

test('a failure that may pass is retried, one that needs a person is not', async () => {
  const signal = new AbortController().signal
  const failing = (kind: 'timeout' | 'auth') =>
    channel(mailer(() => Promise.reject(new MailSendError(kind, 'secret reply'))).m).send(
      recipient,
      message,
      signal,
    )
  expect(await failing('timeout')).toEqual({
    outcome: 'failed',
    error: 'notify.errors.timeout',
    retry: true,
  })
  // the server's reply never reaches the row: only the translated kind
  expect(await failing('auth')).toEqual({
    outcome: 'failed',
    error: 'notify.errors.auth',
    retry: false,
  })
})

test('the digest has a heading per section, its lines and «e altre N»', async () => {
  const { m, sent } = mailer(() => Promise.resolve('sent'))
  const digest: RenderedMessage = {
    level: 'info',
    title: 'Il riepilogo di lunedì 23 novembre',
    context: 'Agenzia Luce',
    lines: [],
    more: 0,
    link: null,
    sections: [
      { title: 'Ieri sono usciti 2 post', lines: ['Forno Luce · «Pane caldo»'], more: 0 },
      { title: 'Da sistemare', lines: ['Forno Luce · «Torta»: non è uscito'], more: 3 },
    ],
  }
  await channel(m).send(recipient, digest, new AbortController().signal)
  const [email] = sent
  expect(email?.text).toMatch(/Ieri sono usciti 2 post[\s\S]*«Pane caldo»[\s\S]*Da sistemare/)
  expect(email?.text).toContain('notify.more {"n":"3"}')
  expect(email?.html).toContain('Da sistemare')
})

test('an agency’s notification carries its look and logo; the platform’s stays Feedway’s', async () => {
  const { m, sent } = mailer(() => Promise.resolve('sent'))
  const asked: string[] = []
  const branded = createEmailChannel({
    mailer: m,
    t,
    productName: 'Feedway',
    panelUrl: new URL('https://pannello.example.test/'),
    agencyEmail: (organizationId) => {
      asked.push(organizationId)
      return Promise.resolve({
        brand: {
          name: 'Agenzia Luce',
          logoUrl: 'cid:agency-logo@feedway',
          color: { background: '#1565c0', text: '#ffffff' },
          footer: 'Agenzia Luce srl',
          sentWith: 'Inviato con Feedway',
        },
        images: [{ cid: 'agency-logo@feedway', content: Buffer.from('png') }],
      })
    },
  })
  const signal = new AbortController().signal
  await branded.send(recipient, message, signal)
  await branded.send({ ...recipient, organizationId: null }, message, signal)
  expect(asked).toEqual(['o'])
  const [agency, platform] = sent
  expect(agency?.html).toContain('src="cid:agency-logo@feedway"')
  expect(agency?.html).toContain('background-color:#1565c0')
  expect(agency?.text).toContain('Agenzia Luce srl · Inviato con Feedway')
  expect(agency?.images).toHaveLength(1)
  expect(platform?.html).toContain('src="cid:logo@feedway"')
  expect(platform?.images).toBeUndefined()
})

// pre-1.0 review: in an agency's email the agency is at the head and the client in the title or
// the line; «Agenzia · Cliente» under the title said them a second time
test('an agency’s email says the agency and the client once', () => {
  const words = (key: string, values: Readonly<Record<string, string>> = {}) =>
    key === 'notify.contextOf' ? `${values['agency'] ?? ''} · ${values['client'] ?? ''}` : key
  const brand = {
    name: 'Agenzia Luce',
    logoUrl: null,
    color: { background: '#1565c0', text: '#ffffff' },
    footer: null,
    sentWith: 'Inviato con Feedway',
  }
  const deps = {
    t: words,
    productName: 'Feedway',
    panelUrl: new URL('https://pannello.example.test/'),
  }
  const said = notificationEmail(deps, message, brand)
  expect(said.text).not.toContain('Agenzia Luce · Forno Luce')
  expect(said.text.match(/Forno Luce/g)).toHaveLength(1)
  // a client no line names stays, on its own
  const unsaid = notificationEmail(deps, { ...message, lines: ['«Pane caldo»: un errore'] }, brand)
  expect(unsaid.text).toContain('\n\nForno Luce\n\n')
  // a logo may be a symbol alone: with one, the agency stays under the title
  const withLogo = notificationEmail(deps, message, {
    ...brand,
    logoUrl: 'cid:agency-logo@feedway',
  })
  expect(withLogo.text).toContain('\n\nAgenzia Luce\n\n')
  expect(withLogo.html).toContain('>Agenzia Luce</p>')
  // the plain text names the agency at its head
  expect(said.text.startsWith('Agenzia Luce\n')).toBe(true)
  // a client named only inside another word is not named
  const inWord = notificationEmail(
    deps,
    { ...message, context: 'Agenzia Luce · Luce', lines: ['Lucerna · «Pane»: un errore'] },
    brand,
  )
  expect(inWord.text).toContain('\n\nLuce\n\n')
  // the platform's email has no agency at its head: the line stays whole
  expect(notificationEmail(deps, message).text).toContain('Agenzia Luce · Forno Luce')
  // the reason says the notifications are on: no «only when your account needs it»
  expect(said.text).not.toContain('email.layout.serviceNotice')
})
