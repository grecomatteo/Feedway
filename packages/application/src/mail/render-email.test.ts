import { describe, expect, test } from 'vitest'
import { renderEmail, type EmailContent } from './render-email.js'

const base: EmailContent = {
  preheader: 'Crea il tuo account per entrare.',
  title: 'Giulia ti ha invitato in Studio Riva',
  blocks: [
    { kind: 'paragraph', text: 'Studio Riva usa Feedway.' },
    {
      kind: 'button',
      label: 'Crea il tuo account',
      url: 'https://pannello.example.test/attiva?t=a&b=c',
      tone: 'primary',
    },
    { kind: 'box', title: 'L’invito scade tra 72 ore', text: 'Puoi usarlo fino a giovedì.' },
    { kind: 'paragraph', text: 'Non conosci Studio Riva? Ignora questa email.', tone: 'muted' },
  ],
  footerReason: 'Ricevi questa email perché Giulia ti ha invitato.',
  productName: 'Feedway',
  logoUrl: 'cid:logo@feedway',
  chrome: {
    buttonFallback: 'Se il pulsante non funziona, copia questo indirizzo nel browser:',
    serviceNotice: 'È un messaggio di servizio: lo inviamo solo quando serve al tuo account.',
  },
}

describe('html', () => {
  test('the info box of E5 is blue with a blue border; the plain box stays neutral', () => {
    const { html } = renderEmail({
      ...base,
      blocks: [{ kind: 'box', title: 'Abbiamo avvisato', text: 'Anche il vecchio.', tone: 'info' }],
    })
    expect(html).toContain('background-color:#E7EFFA;border:1px solid #1F5AA6;')
    expect(renderEmail(base).html).not.toContain('#E7EFFA')
  })

  test('a light-only page for email clients, at most 600 px wide, with the hidden preheader first', () => {
    const { html } = renderEmail(base)
    expect(html).toMatch(/^<!doctype html>/i)
    expect(html).toContain('<meta name="color-scheme" content="light">')
    expect(html).toContain('<meta name="supported-color-schemes" content="light">')
    expect(html).toContain('max-width:600px')
    expect(html.match(/<style/g)).toHaveLength(1)
    expect(html).toContain('@media (max-width:480px)')
    const body = html.slice(html.indexOf('<body'))
    expect(body.indexOf('Crea il tuo account per entrare.')).toBeLessThan(
      body.indexOf('Studio Riva usa Feedway.'),
    )
    expect(body).toMatch(/<div[^>]*display:none[^>]*>Crea il tuo account per entrare\./)
  })

  test('the only image is the logo, 176×51, named after the product, with no link around it', () => {
    const { html } = renderEmail(base)
    const images = html.match(/<img\b[^>]*>/g) ?? []
    expect(images).toHaveLength(1)
    expect(images[0]).toContain('src="cid:logo@feedway"')
    expect(images[0]).toContain('alt="Feedway"')
    expect(images[0]).toContain('width="176"')
    expect(images[0]).toContain('height="51"')
    expect(html).not.toMatch(/<a\b[^>]*>\s*<img/)
  })

  test('no tracking: no utm parameters, no unsubscribe, links only to the button address', () => {
    const { html } = renderEmail(base)
    expect(html).not.toMatch(/utm_/i)
    expect(html).not.toMatch(/unsubscribe|disiscri/i)
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1])
    expect(new Set(hrefs)).toEqual(new Set(['https://pannello.example.test/attiva?t=a&amp;b=c']))
  })

  test('the button is a coloured cell with a link, followed by the address in clear', () => {
    const { html } = renderEmail(base)
    expect(html).toMatch(/bgcolor="#FF762E"[^>]*>\s*<a href="https:\/\/pannello/)
    expect(html).toContain('Se il pulsante non funziona, copia questo indirizzo nel browser:')
    expect(html).toMatch(
      /word-break:break-all[^>]*>https:\/\/pannello\.example\.test\/attiva\?t=a&amp;b=c</,
    )
  })

  test('the button is a full colour with no frame; a colour too pale for the card has a hairline', () => {
    const { html } = renderEmail(base)
    expect(html).not.toMatch(/email-btn[^>]*>\s*<tr><td[^>]*border:2px/)
    expect(html).toMatch(/bgcolor="#FF762E" style="background-color:#FF762E;border-radius:8px;"/)
    const pale = renderEmail({
      ...base,
      brand: {
        name: 'Studio',
        logoUrl: null,
        color: { background: '#fff3c4', text: '#242321' },
        footer: null,
        sentWith: 'Inviato con Feedway',
      },
    })
    expect(pale.html).toContain('background-color:#fff3c4;border:1px solid #E3DFD7;')
  })

  test('the danger button is red with white text', () => {
    const { html } = renderEmail({
      ...base,
      blocks: [{ kind: 'button', label: 'Blocca', url: 'https://x.test/b', tone: 'danger' }],
    })
    expect(html).toContain('bgcolor="#B5174B"')
    expect(html).toMatch(/color:#FFFFFF[^>]*>Blocca</)
  })

  test('every text has a colour and the footer sits outside the card', () => {
    const { html } = renderEmail(base)
    for (const tag of html.match(/<(p|h1)\b[^>]*>/g) ?? []) expect(tag).toMatch(/color:#/)
    const card = html.indexOf('background-color:#FFFFFF')
    expect(html.indexOf('Ricevi questa email perché')).toBeGreaterThan(
      html.indexOf('Ignora questa email'),
    )
    expect(card).toBeGreaterThan(-1)
  })
})

describe('escaping', () => {
  const hostile = '<script>alert(1)</script> "Riva" & l\'altra'

  test('names with markup and quotes are escaped everywhere, attributes included', () => {
    const { html, text } = renderEmail({
      ...base,
      preheader: hostile,
      title: hostile,
      productName: hostile,
      footerReason: hostile,
      blocks: [
        { kind: 'paragraph', text: hostile },
        { kind: 'lead', lead: hostile, text: hostile },
        { kind: 'box', title: hostile, text: hostile },
        { kind: 'details', rows: [{ label: hostile, value: hostile }] },
        { kind: 'list', title: hostile, items: [hostile] },
      ],
    })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('"Riva"')
    expect(html).not.toContain("l'altra")
    expect(html).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt; &quot;Riva&quot; &amp; l&#39;altra',
    )
    expect(html).toContain('alt="&lt;script&gt;')
    // the plain text is not markup: it keeps the value as it is
    expect(text).toContain(hostile)
  })

  test('quotes in a link cannot leave the attribute', () => {
    const url = 'https://x.test/a?n="><script>alert(1)</script>&q=\'x'
    const { html } = renderEmail({
      ...base,
      blocks: [{ kind: 'button', label: 'Vai', url, tone: 'primary' }],
    })
    expect(html).not.toContain('<script>')
    expect(html).not.toMatch(/href="[^"]*"[^>]*><script/)
    expect(html).toContain('href="https://x.test/a?n=&quot;&gt;&lt;script&gt;')
  })

  test.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,x',
    'ftp://x.test',
    'not a url',
  ])('a link to %s is refused', (url) => {
    expect(() =>
      renderEmail({ ...base, blocks: [{ kind: 'button', label: 'Vai', url, tone: 'primary' }] }),
    ).toThrow(/link/)
  })

  test('the logo is an image inside the message or a web address, nothing else', () => {
    expect(() => renderEmail({ ...base, logoUrl: 'javascript:alert(1)' })).toThrow(/logo/)
    expect(() => renderEmail({ ...base, logoUrl: 'cid:"onerror=x' })).toThrow(/logo/)
    expect(renderEmail({ ...base, logoUrl: 'https://pannello.example.test/l.png' }).html).toContain(
      'src="https://pannello.example.test/l.png"',
    )
  })
})

describe('plain text', () => {
  test('title, paragraphs, "Label:" and the address, the box in one sentence, then the footer', () => {
    const { text } = renderEmail(base)
    expect(text).toBe(
      [
        'Giulia ti ha invitato in Studio Riva',
        'Studio Riva usa Feedway.',
        'Crea il tuo account:\nhttps://pannello.example.test/attiva?t=a&b=c',
        'L’invito scade tra 72 ore: puoi usarlo fino a giovedì.',
        'Non conosci Studio Riva? Ignora questa email.',
        '--\nFeedway\nRicevi questa email perché Giulia ti ha invitato. È un messaggio di servizio: lo inviamo solo quando serve al tuo account.',
      ].join('\n\n'),
    )
  })

  test('a lead and its text share a line, details are "Label: value" lines', () => {
    const { text, html } = renderEmail({
      ...base,
      blocks: [
        {
          kind: 'details',
          rows: [
            { label: 'Quando', value: 'lunedì' },
            { label: 'Dispositivo', value: 'Chrome su Windows' },
          ],
        },
        { kind: 'lead', lead: 'Sei stato tu?', text: 'Non devi fare nulla.' },
      ],
    })
    expect(text).toContain(
      'Quando: lunedì\nDispositivo: Chrome su Windows\n\nSei stato tu? Non devi fare nulla.',
    )
    expect(html).toMatch(/font-weight:600[^>]*>Sei stato tu\?<\/p>/)
  })
})

test('a list has its heading on a line of its own and an item per line, in both versions', () => {
  const { html, text } = renderEmail({
    ...base,
    blocks: [
      { kind: 'list', title: 'Oggi escono 2 post', items: ['18:00 · Forno', '19:00 · Riva'] },
    ],
  })
  expect(text).toContain('Oggi escono 2 post\n- 18:00 · Forno\n- 19:00 · Riva')
  expect(html).toContain('font-weight:600;color:#242321;">Oggi escono 2 post</p>')
  expect(html).toContain('18:00 · Forno</p>')
})

describe('the agency’s brand', () => {
  const brand = {
    name: 'Studio <Riva>',
    logoUrl: 'cid:agency-logo@feedway',
    color: { background: '#1a237e', text: '#ffffff' },
    footer: 'Studio Riva srl\n<b>Via Roma 1</b>, Bari',
    sentWith: 'Inviato con Feedway',
  }

  test('without a brand the email is Feedway’s, as before', () => {
    const { html } = renderEmail(base)
    expect(html).toContain('src="cid:logo@feedway"')
    expect(html).toContain('background-color:#FF762E')
    expect(html).not.toContain('Inviato con')
  })

  test('the agency’s logo heads the email, its colour paints the strip and the button', () => {
    const { html } = renderEmail({ ...base, brand })
    expect(html).toContain('src="cid:agency-logo@feedway"')
    expect(html).toContain('alt="Studio &lt;Riva&gt;"')
    // no background on the picture: it showed as two hairlines around the logo (prova 0.16.0)
    expect(html).toMatch(/<img src="cid:agency-logo@feedway"[^>]*style="(?![^"]*background)[^"]*"/)
    expect(html).not.toContain('cid:logo@feedway')
    expect(html).toContain('data-brand-strip')
    expect(html).toMatch(/data-brand-strip[^>]*background-color:#1a237e/)
    expect(html).toMatch(/background-color:#1a237e;[^"]*"><a [^>]*color:#ffffff;/)
    // the danger button keeps its red: the agency's colour is never a warning
    const danger = renderEmail({
      ...base,
      brand,
      blocks: [{ kind: 'button', label: 'Blocca', url: 'https://x.test/', tone: 'danger' }],
    })
    expect(danger.html).toContain('background-color:#B5174B')
  })

  test('without a logo the agency’s name stands in its place', () => {
    const { html } = renderEmail({ ...base, brand: { ...brand, logoUrl: null } })
    expect(html).not.toContain('<img')
    expect(html).toContain('>Studio &lt;Riva&gt;</p>')
  })

  test('the footer is two lines: the agency’s text with «Inviato con Feedway», then why', () => {
    const { html, text } = renderEmail({ ...base, brand })
    expect(html).toContain(
      'Studio Riva srl<br>&lt;b&gt;Via Roma 1&lt;/b&gt;, Bari · Inviato con Feedway</p>',
    )
    expect(html).not.toContain('<b>Via Roma 1</b>')
    expect(text).toContain(
      '--\nStudio Riva srl\n<b>Via Roma 1</b>, Bari · Inviato con Feedway\nRicevi questa email perché Giulia ti ha invitato. È un messaggio di servizio',
    )
    const none = renderEmail({ ...base, brand: { ...brand, footer: null } })
    expect(none.text).toContain('--\nInviato con Feedway\nRicevi')
    // the footer has two paragraphs, nothing more
    const footer = html.slice(html.lastIndexOf('</table>\n</td></tr>\n<tr>'))
    expect(footer.match(/<p /g)).toHaveLength(2)
  })

  test('the plain text starts with the agency’s name, as the head of the HTML', () => {
    const { text } = renderEmail({ ...base, brand: { ...brand, footer: null } })
    expect(text.startsWith('Studio <Riva>\n\nGiulia ti ha invitato in Studio Riva')).toBe(true)
  })

  test('without its service notice the reason stands alone', () => {
    const { text } = renderEmail({
      ...base,
      chrome: { ...base.chrome, serviceNotice: null },
    })
    expect(text.endsWith('--\nFeedway\nRicevi questa email perché Giulia ti ha invitato.')).toBe(
      true,
    )
  })

  test('a colour that is not #rrggbb, or text that does not read on it, never goes out', () => {
    for (const color of [
      { background: 'red', text: '#ffffff' },
      { background: '#1a237e;x:y', text: '#ffffff' },
      { background: '#1a237e', text: '#242321' },
      { background: '#808080', text: '#ffffff' },
    ])
      expect(() => renderEmail({ ...base, brand: { ...brand, color } })).toThrow()
    expect(() =>
      renderEmail({ ...base, brand: { ...brand, logoUrl: 'javascript:alert(1)' } }),
    ).toThrow()
  })
})
