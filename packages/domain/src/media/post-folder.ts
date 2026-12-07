import type { PostType } from '../rules/types.js'
import { instantToZoned } from '../time/zoned.js'

// «Una cartella per ogni post» (prova 0.19.0, punto 2.3b): when a post goes out, the files it
// used still outside any folder go into a folder of their own, named after the post.

/** The words of the text in the name, at most: the date and the type take the rest. */
export const POST_FOLDER_WORDS_MAX_LENGTH = 40

const TYPE_LABELS: Record<PostType, string> = {
  photo: 'Foto',
  carousel: 'Carosello',
  reel: 'Reel',
  story: 'Storia',
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
/** hashtags, mentions and links say little in a folder's name */
const NOISE = /^(?:[#@]\S*|https?:\/\/\S*|www\.\S*)$/i
/** what a cut sentence should not end with */
const TRAILING = new Set([' ', '.', ',', ';', ':', '!', '?', '…', '–', '—', '-'])

/** Without the trailing spaces and punctuation; a loop, not a regex that backtracks (CodeQL). */
function trimTrailing(text: string): string {
  let end = text.length
  while (end > 0 && (TRAILING.has(text.charAt(end - 1)) || /\s/.test(text.charAt(end - 1)))) end--
  return text.slice(0, end)
}

/** The first line of the text that has words, cleaned for a folder's name; '' when none. */
function firstWords(caption: string): string {
  for (const line of caption.split(/\r?\n/)) {
    const words = line
      .replace(CONTROL, ' ')
      .split(/\s+/)
      .filter((w) => w !== '' && !NOISE.test(w))
      .join(' ')
      .replace(/[/\\]/g, '-')
    const trimmed = trimTrailing(words)
    if (trimmed !== '') return cut(trimmed)
  }
  return ''
}

/**
 * At most `POST_FOLDER_WORDS_MAX_LENGTH` UTF-16 units (what `folderName` counts, an emoji is
 * two), cut on a word or else between characters, «…» when cut.
 */
function cut(words: string): string {
  if (words.length <= POST_FOLDER_WORDS_MAX_LENGTH) return words
  let head = ''
  for (const char of words) {
    if (head.length + char.length > POST_FOLDER_WORDS_MAX_LENGTH) break
    head += char
  }
  const space = words[head.length] === ' ' ? head.length : head.lastIndexOf(' ')
  const kept = space > 0 ? head.slice(0, space) : head
  return `${trimTrailing(kept)}…`
}

/**
 * «2026-12-07 Carosello – Calendario dell'Avvento»: the day it went out in the post's zone, its
 * type and the first words of its text. Always a name `folderName` accepts, with room for « (N)».
 */
export function postFolderName(post: {
  publishedAt: Date
  timeZone: string
  type: PostType
  caption: string
}): string {
  const { localDate } = instantToZoned(post.publishedAt, post.timeZone)
  const head = `${localDate} ${TYPE_LABELS[post.type]}`
  const words = post.type === 'story' ? '' : firstWords(post.caption)
  return words === '' ? head : `${head} – ${words}`
}

/** The name, or with « (2)», « (3)»… when a folder beside it has it, whatever the case. */
export function nextFreeFolderName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLocaleLowerCase('it')))
  if (!used.has(name.toLocaleLowerCase('it'))) return name
  for (let n = 2; ; n++) {
    const candidate = `${name} (${String(n)})`
    if (!used.has(candidate.toLocaleLowerCase('it'))) return candidate
  }
}
