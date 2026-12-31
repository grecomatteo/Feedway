import { describe, expect, it, vi } from 'vitest'
import { handleMailer, type MailerEnv } from './demo-mailer.ts'

const request = {
  name: 'Paola Rossi',
  agency: 'Studio Aurora',
  email: 'paola@example.com',
  phone: '',
  clients: '',
  message: 'Ciao',
}
const date = new Date('2027-01-04T10:00:00Z')

// a setting left out of Cloudflare reads as undefined
function env(over: { [K in keyof MailerEnv]?: MailerEnv[K] | undefined } = {}) {
  const sent: unknown[] = []
  const send = vi.fn((message: unknown) => {
    sent.push(message)
    return Promise.resolve()
  })
  return {
    send,
    sent,
    env: {
      MAIL: { send },
      DEMO_FROM: 'demo@feedway.it',
      DEMO_TO: 'owner@example.com',
      ...over,
    } as MailerEnv,
  }
}

const make = (from: string, to: string, raw: string) => ({ from, to, raw })

function send(body: unknown) {
  return new Request('https://demo-mail/send', { method: 'POST', body: JSON.stringify(body) })
}

describe('handleMailer', () => {
  it('sends one email from DEMO_FROM to DEMO_TO with Reply-To the sender', async () => {
    const e = env()
    const res = await handleMailer(send(request), e.env, make, date)
    expect(res.status).toBe(200)
    expect(e.send).toHaveBeenCalledTimes(1)
    const message = e.sent[0] as { from: string; to: string; raw: string }
    expect(message.from).toBe('demo@feedway.it')
    expect(message.to).toBe('owner@example.com')
    expect(message.raw).toContain('Reply-To: paola@example.com')
    expect(message.raw).toMatch(/Message-ID: <[0-9a-f-]+@feedway\.it>/)
  })

  it('refuses a request that does not pass the form checks', async () => {
    const e = env()
    const res = await handleMailer(
      send({ ...request, email: 'x\r\nBcc: a@b.c' }),
      e.env,
      make,
      date,
    )
    expect(res.status).toBe(422)
    expect(e.send).not.toHaveBeenCalled()
    expect((await handleMailer(send('nope'), e.env, make, date)).status).toBe(422)
  })

  it('answers 503 without a setting, and names what is missing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const over of [{ DEMO_FROM: undefined }, { DEMO_TO: '' }, { MAIL: undefined }]) {
      const e = env(over)
      const res = await handleMailer(send(request), e.env, make, date)
      expect(res.status).toBe(503)
      expect(e.send).not.toHaveBeenCalled()
    }
    const health = await handleMailer(
      new Request('https://demo-mail/health'),
      env({ DEMO_FROM: 'not-an-address' }).env,
      make,
      date,
    )
    expect(health.status).toBe(503)
    expect(await health.json()).toEqual({ ready: false, missing: ['DEMO_FROM'] })
    error.mockRestore()
  })

  it('is healthy with every setting', async () => {
    const res = await handleMailer(new Request('https://demo-mail/health'), env().env, make, date)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ready: true })
  })

  it('answers 502 when Cloudflare refuses the email', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const e = env()
    e.send.mockRejectedValueOnce(
      Object.assign(new Error('no'), { code: 'E_RECIPIENT_NOT_ALLOWED' }),
    )
    const res = await handleMailer(send(request), e.env, make, date)
    expect(res.status).toBe(502)
    expect(error.mock.calls.flat().join(' ')).toContain('E_RECIPIENT_NOT_ALLOWED')
    error.mockRestore()
  })

  it('answers 404 to any other path', async () => {
    const res = await handleMailer(new Request('https://demo-mail/'), env().env, make, date)
    expect(res.status).toBe(404)
  })
})
