import { expect, test } from 'vitest'
import { preferredAgency } from '../app/utils/preferred-agency.ts'

// A new connection or token proposes the agency the person comes from (prova 0.16.0, nota 9).

const list = [{ slug: 'prova' }, { slug: 'trendy' }, { slug: 'luce' }]

test('the first slug that names one of the agencies wins', () => {
  expect(preferredAgency(list, ['', 'trendy', 'luce'])).toEqual({ slug: 'trendy' })
  expect(preferredAgency(list, [null, 'altrove', 'luce'])).toEqual({ slug: 'luce' })
})

test('none known: the first of the list, none at all: nothing', () => {
  expect(preferredAgency(list, [undefined, 'altrove'])).toEqual({ slug: 'prova' })
  expect(preferredAgency<{ slug: string }>([], ['trendy'])).toBeUndefined()
})
