import { describe, expect, test } from 'vitest'
import { csvCells, readSheet, sheetTemplate } from '../app/utils/sheet-import.ts'
import { sheetTemplateRows, templateXlsx } from '../app/utils/sheet-template.ts'
import { readZipIndex } from '../app/utils/zip-index.ts'

// The template of «Da un foglio» (spec §11.6 point 2), also as .xlsx (Matteo, 29/11): the same
// rows as the CSV, written by our own code (no library), read back by our own reader.

describe('the template of the sheet', () => {
  test('the CSV and the .xlsx have the same rows', async () => {
    const rows = sheetTemplateRows('2026-12-10')
    const file = new File([templateXlsx(rows)], 'modello-in-blocco.xlsx')
    const xlsx = await readSheet(file)
    const csv = csvCells(sheetTemplate('2026-12-10'))
    // empty cells at the end of a row are not written in the workbook: the same row
    const trimmed = (rows: readonly (readonly string[])[]) =>
      rows.map((r) => r.slice(0, r.findLastIndex((c) => c !== '') + 1))
    expect(trimmed(xlsx.rows)).toEqual(trimmed(csv.rows))
    expect(rows).toEqual(csv.rows)
    expect(xlsx.lines).toEqual([1, 2, 3])
    expect(xlsx.date1904).toBe(false)
  })

  test('a zip as Excel expects it: the parts of a workbook, stored', async () => {
    const entries = await readZipIndex(new Blob([templateXlsx(sheetTemplateRows('2026-12-10'))]))
    expect(entries.map((e) => e.name).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ])
    expect(entries.every((e) => e.method === 0 && e.size === e.compressedSize)).toBe(true)
  })

  test('texts with accents, quotes and `<` stay as they are', async () => {
    const rows = [['testo'], ['caffè «e» perché <b> & "più"']]
    const cells = await readSheet(new File([templateXlsx(rows)], 'x.xlsx'))
    expect(cells.rows).toEqual(rows)
  })
})
