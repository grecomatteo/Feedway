import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// On an iPhone, Safari offers the person's own address and name above the keyboard of a field it
// takes for a contact field, and one wrong tap puts a home address in a public post (prova 0.19.0,
// 2.1.4). Every field where people write freely says so: `autocomplete` written on the tag. Nuxt
// UI's `UInput` already renders `autocomplete="off"` unless told otherwise; its `UTextarea`, and
// the plain `textarea` and `input`, render nothing, so those are the ones checked here.

const APP = new URL('../app/', import.meta.url).pathname

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.vue') ? [path] : []
  })
}

// An opening tag, attributes included, across lines; a quoted `>` does not end it.
const TAG = /<(textarea|UTextarea|input)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g
const NOT_TEXT = new Set(['checkbox', 'radio', 'file', 'hidden', 'range', 'color', 'number'])
// What Safari matches to offer a contact card, in the ids and names of a free text field.
const CONTACT_WORD = /name|address|nome|indirizzo|street|city/i

type Field = { tag: string; where: string; attributes: string }

const fields: Field[] = sources(APP).flatMap((file) => {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(TAG)].flatMap((match) => {
    const attributes = match[2] ?? ''
    const type = /\btype="([^"]+)"/.exec(attributes)?.[1]
    if (match[1] === 'input' && type && NOT_TEXT.has(type)) return []
    const line = text.slice(0, match.index).split('\n').length
    return [
      { tag: match[1] ?? '', where: `${file.replace(APP, 'app/')}:${String(line)}`, attributes },
    ]
  })
})

test('the scan finds the text fields of the panel', () => {
  expect(fields.length).toBeGreaterThan(10)
})

test('every text field says what the browser may fill in', () => {
  const silent = fields.filter((f) => !/\s:?autocomplete=/.test(f.attributes)).map((f) => f.where)
  expect(silent).toEqual([])
})

test('a free text field has no id or name that reads like a contact field', () => {
  const contact = fields
    .filter((f) => /\sautocomplete="off"/.test(f.attributes))
    .filter((f) => {
      const names = [...f.attributes.matchAll(/\s(?:id|name)="([^"]+)"/g)]
      return names.some((m) => CONTACT_WORD.test(m[1] ?? ''))
    })
    .map((f) => f.where)
  expect(contact).toEqual([])
})

// `autocomplete="off"` is not enough: Safari ignores it, unless the field is named «search». On
// a real iPhone (prova 0.21.3, C.1) that name alone took the home address away from the post's
// text and the notes, and gave the text its corrector back.
test('a box people write in is named «search», so an iPhone offers no address over it', () => {
  const written = fields.filter(
    (f) =>
      (f.tag !== 'input' && !/\sreadonly\b/.test(f.attributes)) ||
      /id="post-note"/.test(f.attributes),
  )
  expect(written.length).toBeGreaterThan(6)
  expect(written.filter((f) => !/\sname="search"/.test(f.attributes)).map((f) => f.where)).toEqual(
    [],
  )
})

// Safari seems to decide «Inserisci info», the button on the keyboard's bar, for a whole form (not
// verified on an iPhone): the post's text sits in a form of its own.
test('the text of the post is in a form of its own', () => {
  const editor = readFileSync(join(APP, 'components/post/CaptionEditor.vue'), 'utf8')
  const form = /<form\b[\s\S]*?<\/form>/.exec(editor)?.[0] ?? ''
  expect(form).toContain('id="post-caption-text"')
})
