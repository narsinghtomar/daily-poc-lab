import { describe, expect, it } from 'vitest'
import { COLUMNS } from '../src/data/schema.ts'
import { csvField, csvHeader, generateCsv, makeRow, mulberry32, rowToCsv } from './fixture.ts'

/** Minimal RFC 4180 reader, only used to check the generator's output round-trips. */
function readCsv(text: string): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { record.push(field); field = '' }
    else if (ch === '\n') { record.push(field); records.push(record); record = []; field = '' }
    else field += ch
  }
  if (field || record.length) { record.push(field); records.push(record) }
  return records
}

const csvOf = (rows: number, seed = 42, batch?: number) => [...generateCsv(rows, seed, batch)].join('')

describe('mulberry32', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = mulberry32(7)
    const b = mulberry32(7)
    const seqA = Array.from({ length: 1000 }, a)
    expect(seqA).toEqual(Array.from({ length: 1000 }, b))
    expect(seqA.every((n) => n >= 0 && n < 1)).toBe(true)
    expect(mulberry32(8)()).not.toBe(mulberry32(7)())
  })
})

describe('csvField', () => {
  it('leaves plain values alone', () => {
    expect(csvField('Berlin')).toBe('Berlin')
    expect(csvField(42)).toBe('42')
    expect(csvField(true)).toBe('true')
  })

  it('quotes commas, quotes and newlines and doubles inner quotes', () => {
    expect(csvField('a,b')).toBe('"a,b"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField('line1\nline2')).toBe('"line1\nline2"')
  })
})

describe('makeRow', () => {
  it('produces values inside the documented ranges', () => {
    const rand = mulberry32(1)
    for (let id = 1; id <= 2000; id++) {
      const row = makeRow(id, rand)
      expect(row.id).toBe(id)
      expect(row.salary).toBeGreaterThanOrEqual(30_000)
      expect(row.salary).toBeLessThan(200_000)
      expect(row.score).toBeGreaterThanOrEqual(0)
      expect(row.score).toBeLessThanOrEqual(100)
      expect(row.joined).toMatch(/^20(1[5-9]|2[0-4])-\d{2}-\d{2}$/)
      expect(row.email).toMatch(/^[a-z0-9.]+@example\.com$/)
    }
  })

  it('transliterates accents in emails instead of dropping letters', () => {
    const rand = mulberry32(42)
    const rows = Array.from({ length: 500 }, (_, i) => makeRow(i + 1, rand))
    const garcia = rows.find((r) => r.name.endsWith('García'))
    expect(garcia?.email).toContain('.garcia.')
  })
})

describe('generateCsv', () => {
  it('is byte-identical for the same seed and differs for another seed', () => {
    expect(csvOf(500)).toBe(csvOf(500))
    expect(csvOf(500, 1)).not.toBe(csvOf(500, 2))
  })

  it('does not depend on the chunk size', () => {
    expect(csvOf(2500, 42, 7)).toBe(csvOf(2500, 42, 1000))
  })

  it('ends every chunk on a line boundary', () => {
    for (const chunk of generateCsv(2500, 42, 300)) expect(chunk.endsWith('\n')).toBe(true)
  })

  it('round-trips through an RFC 4180 reader with header + one record per row', () => {
    const rows = 3000
    const records = readCsv(csvOf(rows))
    expect(records[0]).toEqual([...COLUMNS])
    expect(records).toHaveLength(rows + 1)
    expect(records.every((r) => r.length === COLUMNS.length)).toBe(true)
    expect(records.slice(1).map((r) => Number(r[0]))).toEqual(Array.from({ length: rows }, (_, i) => i + 1))

    const rand = mulberry32(42)
    const expected = makeRow(1, rand)
    expect(records[1]).toEqual(COLUMNS.map((c) => String(expected[c])))
  })

  it('exercises the quoting paths the parser must handle', () => {
    const csv = csvOf(1000)
    expect(csv).toContain('"Remote, part-time"')
    expect(csv).toContain('"Said ""call after 5pm"""')
    expect(csv).toContain('"Moved teams\nin Q2"')
  })

  it('writes only the header for zero rows', () => {
    expect(csvOf(0)).toBe(`${csvHeader()}\n`)
  })

  it('rowToCsv joins columns in schema order', () => {
    const row = makeRow(9, mulberry32(3))
    expect(rowToCsv(row).startsWith(`9,${row.name},`)).toBe(true)
  })
})
