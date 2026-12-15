import { describe, expect, it } from 'vitest'
import { generateCsv, makeRow, mulberry32 } from '../../scripts/fixture.ts'
import { COLUMNS } from '../data/schema.ts'
import { loadRows, type LoadProgress } from './load.ts'
import { toRow } from './rows.ts'

/** Splits UTF-8 bytes into fixed-size chunks, so multi-byte chars and quoted fields land on boundaries. */
function streamOf(text: string, chunkBytes: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let offset = 0
  return new ReadableStream({
    pull(ctrl) {
      if (offset >= bytes.length) return ctrl.close()
      ctrl.enqueue(bytes.subarray(offset, offset + chunkBytes))
      offset += chunkBytes
    },
  })
}

const csvOf = (rows: number, seed = 42) => [...generateCsv(rows, seed)].join('')

describe('loadRows', () => {
  it('round-trips the fixture generator into identical typed rows', async () => {
    const n = 3000
    const rand = mulberry32(42)
    const expected = Array.from({ length: n }, (_, i) => makeRow(i + 1, rand))
    for (const chunk of [7, 1024, 65_536]) {
      const { rows, bytes } = await loadRows(streamOf(csvOf(n), chunk))
      expect(rows, `chunk ${chunk}`).toEqual(expected)
      expect(bytes).toBe(new TextEncoder().encode(csvOf(n)).byteLength)
    }
  })

  it('throttles progress and always reports the final count', async () => {
    const reports: LoadProgress[] = []
    let clock = 0
    const { rows, bytes } = await loadRows(streamOf(csvOf(2000), 4096), {
      onProgress: (p) => reports.push(p),
      progressEveryMs: 50,
      now: () => (clock += 10), // each chunk "takes" 10 ms, so roughly every 5th chunk reports
    })
    const chunks = Math.ceil(bytes / 4096)
    expect(reports.length).toBeGreaterThan(1)
    expect(reports.length).toBeLessThan(chunks / 3)
    expect(reports.at(-1)).toEqual({ bytes, rows: rows.length })
    for (let i = 1; i < reports.length; i++) {
      expect(reports[i].bytes).toBeGreaterThanOrEqual(reports[i - 1].bytes)
      expect(reports[i].rows).toBeGreaterThanOrEqual(reports[i - 1].rows)
    }
  })

  it('rejects a wrong header, a short row and an empty body', async () => {
    await expect(loadRows(streamOf('id,name\n1,a\n', 64))).rejects.toThrow(/Record 1: unexpected header/)
    const short = `${COLUMNS.join(',')}\n1,2,3\n`
    await expect(loadRows(streamOf(short, 64))).rejects.toThrow(/Record 2: expected 11 fields, got 3/)
    await expect(loadRows(streamOf('', 64))).rejects.toThrow(/empty/)
  })
})

describe('toRow', () => {
  const good = ['7', 'Ava Kim', 'ava.kim.7@example.com', 'Tokyo', 'JP', 'Design', '50000', '2020-02-29', 'true', '88.5', '']

  it('converts types', () => {
    expect(toRow(good, 8)).toMatchObject({ id: 7, salary: 50_000, active: true, score: 88.5, notes: '' })
  })

  it('names the column and record on bad values', () => {
    expect(() => toRow(good.with(6, 'lots'), 9)).toThrow('Record 9: salary is not a number: "lots"')
    expect(() => toRow(good.with(0, ''), 9)).toThrow(/id is not a number/)
    expect(() => toRow(good.with(8, 'yes'), 9)).toThrow(/active must be true or false/)
  })
})
