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

type Field = { where: string; attributes: string }

const fields: Field[] = sources(APP).flatMap((file) => {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(TAG)].flatMap((match) => {
    const attributes = match[2] ?? ''
    const type = /\btype="([^"]+)"/.exec(attributes)?.[1]
    if (match[1] === 'input' && type && NOT_TEXT.has(type)) return []
    const line = text.slice(0, match.index).split('\n').length
    return [{ where: `${file.replace(APP, 'app/')}:${String(line)}`, attributes }]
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
      const id = /\s(?:id|name)="([^"]+)"/.exec(f.attributes)?.[1] ?? ''
      return CONTACT_WORD.test(id)
    })
    .map((f) => f.where)
  expect(contact).toEqual([])
})
