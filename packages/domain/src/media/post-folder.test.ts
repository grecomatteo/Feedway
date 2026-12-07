import { expect, test } from 'vitest'
import { FOLDER_NAME_MAX_LENGTH, folderName } from './library.js'
import { POST_FOLDER_WORDS_MAX_LENGTH, nextFreeFolderName, postFolderName } from './post-folder.js'

const at = (iso: string) => new Date(iso)

test('the name of a post’s folder: its local date, its type and the first words of its text', () => {
  expect(
    postFolderName({
      publishedAt: at('2026-12-07T10:00:00Z'),
      timeZone: 'Europe/Rome',
      type: 'carousel',
      caption: "Calendario dell'Avvento\n\nOgni giorno una sorpresa",
    }),
  ).toBe("2026-12-07 Carosello – Calendario dell'Avvento")
})

test('the date is the day in the post’s zone, not in UTC', () => {
  const name = postFolderName({
    publishedAt: at('2026-12-07T23:30:00Z'),
    timeZone: 'Europe/Rome',
    type: 'photo',
    caption: 'Buongiorno',
  })
  expect(name).toBe('2026-12-08 Foto – Buongiorno')
})

test('without text, or with a story, only the date and the type', () => {
  const base = { publishedAt: at('2026-12-07T10:00:00Z'), timeZone: 'Europe/Rome' }
  expect(postFolderName({ ...base, type: 'reel', caption: '   \n ' })).toBe('2026-12-07 Reel')
  expect(postFolderName({ ...base, type: 'story', caption: '' })).toBe('2026-12-07 Storia')
})

test('the first line that has words, without hashtags, mentions or links', () => {
  expect(
    postFolderName({
      publishedAt: at('2026-12-07T10:00:00Z'),
      timeZone: 'Europe/Rome',
      type: 'photo',
      caption: '\n#natale @fornoluce Il pane di Natale https://example.com è arrivato!',
    }),
  ).toBe('2026-12-07 Foto – Il pane di Natale è arrivato')
})

test('long text is cut on a word, with an ellipsis', () => {
  const name = postFolderName({
    publishedAt: at('2026-12-07T10:00:00Z'),
    timeZone: 'Europe/Rome',
    type: 'carousel',
    caption: 'Le dieci ricette delle feste che preparerete con noi in laboratorio questo dicembre',
  })
  const words = name.slice('2026-12-07 Carosello – '.length)
  expect(words.endsWith('…')).toBe(true)
  expect(words.length).toBeLessThanOrEqual(POST_FOLDER_WORDS_MAX_LENGTH + 1)
  expect(words).toBe('Le dieci ricette delle feste che…')
})

test('a single word too long is cut anyway', () => {
  const name = postFolderName({
    publishedAt: at('2026-12-07T10:00:00Z'),
    timeZone: 'Europe/Rome',
    type: 'photo',
    caption: 'x'.repeat(200),
  })
  expect(name).toBe(`2026-12-07 Foto – ${'x'.repeat(POST_FOLDER_WORDS_MAX_LENGTH)}…`)
})

test('the name is always one a folder may have: no slash, no control character', () => {
  const name = postFolderName({
    publishedAt: at('2026-12-07T10:00:00Z'),
    timeZone: 'Europe/Rome',
    type: 'photo',
    caption: 'Prima/dopo\u0007 del restauro\\',
  })
  expect(name).toBe('2026-12-07 Foto – Prima-dopo del restauro')
  expect(folderName(name)).toBe(name)
  expect(name.length).toBeLessThanOrEqual(FOLDER_NAME_MAX_LENGTH - 4)
})

test('a name already taken beside it gets the first free number, whatever the case', () => {
  expect(nextFreeFolderName('2026-12-07 Storia', [])).toBe('2026-12-07 Storia')
  expect(nextFreeFolderName('2026-12-07 Storia', ['2026-12-07 storia'])).toBe(
    '2026-12-07 Storia (2)',
  )
  expect(
    nextFreeFolderName('2026-12-07 Storia', ['2026-12-07 Storia', '2026-12-07 Storia (2)']),
  ).toBe('2026-12-07 Storia (3)')
})

test('emoji count as `folderName` counts them: the name is still one it accepts', () => {
  const name = postFolderName({
    publishedAt: at('2026-12-07T10:00:00Z'),
    timeZone: 'Europe/Rome',
    type: 'photo',
    caption: '🎄'.repeat(40),
  })
  expect(folderName(name)).toBe(name)
  expect(name.length).toBeLessThanOrEqual(FOLDER_NAME_MAX_LENGTH - 4)
  expect(name).toBe(`2026-12-07 Foto – ${'🎄'.repeat(20)}…`)
})

test('a text made to be slow is read in linear time', () => {
  const started = Date.now()
  const name = postFolderName({
    publishedAt: at('2026-12-07T10:00:00Z'),
    timeZone: 'Europe/Rome',
    type: 'photo',
    caption: `Pane${'\t'.repeat(100_000)}x${' .'.repeat(50_000)}`,
  })
  expect(name).toBe('2026-12-07 Foto – Pane x')
  expect(Date.now() - started).toBeLessThan(1000)
})
