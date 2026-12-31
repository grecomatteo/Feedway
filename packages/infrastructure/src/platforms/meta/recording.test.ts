import { expect, test } from 'vitest'
import { createRecordingRedactor } from './recording.js'

test('a recorded answer loses tokens, signed image parameters, cursors, ids, names and Meta texts', () => {
  const redact = createRecordingRedactor()
  const answer = {
    data: [
      {
        id: '112233445566',
        name: 'Forno Luce',
        access_token: 'EAAGreal-page-token',
        picture: {
          data: { url: 'https://scontent.xx.fbcdn.net/p.jpg?_nc_cat=1&oh=00_abc&oe=6A00' },
        },
        instagram_business_account: { id: '178414', username: 'fornoluce' },
      },
    ],
    paging: {
      cursors: { after: 'QVFIcursor' },
      next: 'https://graph.facebook.com/v25.0/998877/owned_pages?access_token=EAAGreal&after=QVFI&limit=50',
    },
    error: { message: "Object with ID '445566' does not exist", code: 100, error_subcode: 33 },
    granular_scopes: [{ scope: 'instagram_basic', target_ids: ['178414'] }],
    client_business_id: '998877',
  }
  const text = JSON.stringify(redact(answer))

  for (const real of [
    '112233445566',
    'Forno Luce',
    'EAAGreal',
    '00_abc',
    '6A00',
    '178414',
    'fornoluce',
    '998877',
    'QVFI',
    '445566',
  ])
    expect(text).not.toContain(real)
  expect(text).toContain('limit=50')
  expect(text).toContain('"error_subcode":33')

  // the same real id gives the same fake id, so references between answers still match
  const again = redact({ id: '178414' }) as { id: string }
  const first = redact(answer) as { granular_scopes: { target_ids: string[] }[] }
  expect(first.granular_scopes[0]?.target_ids[0]).toBe(again.id)
})

test("a picture on Meta's CDN leaves no id or signature: the whole address is replaced", () => {
  // the shape recorded on real Meta on 2026-11-12 (numbers changed): ids in the file name,
  // signatures in _nc_ohc, _nc_oc, oh and oe
  const picture =
    'https://scontent-fra5-1.xx.fbcdn.net/v/t39.30808-1/111222333_444555666777_888999_n.png' +
    '?stp=cp0_dst-png_s50x50&_nc_cat=105&_nc_sid=f907e8&_nc_ohc=SIGNED1&_nc_oc=SIGNED2' +
    '&oh=00_SIGNED3&oe=6A00'
  const instagram = 'https://scontent.cdninstagram.com/v/t51.2885-19/123456_789_n.jpg?_nc_ht=x'
  const lookaside =
    'https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=246813579&ext=1&hash=SIGNED4'
  const text = JSON.stringify(
    createRecordingRedactor()({
      picture: { data: { url: picture } },
      profile_picture_url: instagram,
      avatar: lookaside,
    }),
  )
  for (const real of [
    '111222333',
    '444555666777',
    '888999',
    'SIGNED',
    'f907e8',
    '123456',
    '_nc_',
    '246813579',
  ])
    expect(text).not.toContain(real)
  expect(text).toContain('https://scontent.example.invalid/picture.jpg')
})

test("a recorded post keeps neither the client's text nor the link to it", () => {
  const redact = createRecordingRedactor()
  const out = JSON.stringify(
    redact({
      data: [
        {
          id: '17900000000000001',
          caption: 'Pane caldo alle 7',
          permalink: 'https://www.instagram.com/p/AbC123/',
          shortcode: 'AbC123',
        },
      ],
    }),
  )
  for (const kept of ['Pane caldo', 'AbC123', '17900000000000001']) expect(out).not.toContain(kept)
})

test('a Page token answer and a Facebook post leave nothing real', () => {
  const redact = createRecordingRedactor()
  const out = JSON.stringify([
    redact({ id: '5000000000000001', access_token: 'EAAPageToken' }),
    redact({
      data: [
        {
          id: '5000000000000001_7100000000000001',
          message: 'Pane caldo alle 7',
          description: 'Il reel del forno',
          permalink_url: 'https://www.facebook.com/5000000000000001/posts/7100000000000001',
        },
      ],
    }),
    redact({ success: true, post_id: 7300000000000001 }),
    redact({
      video_id: '7400000000000001',
      upload_url: 'https://rupload.facebook.com/video-upload/v25.0/7400000000000001',
      uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/7400000000000001?sig=SECRET',
    }),
  ])
  for (const kept of [
    'EAAPageToken',
    'Pane caldo',
    'Il reel',
    '5000000000000001',
    '7100000000000001',
    '7300000000000001',
    '7400000000000001',
  ])
    expect(out).not.toContain(kept)
})
