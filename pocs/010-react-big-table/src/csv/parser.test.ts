import { describe, expect, it } from 'vitest'
import { CsvParseError, CsvParser, parseCsv } from './parser.ts'

/** Feeds `text` in pieces of `size` chars and collects every record. */
function parseInChunks(text: string, size: number): string[][] {
  const parser = new CsvParser()
  const out: string[][] = []
  for (let i = 0; i < text.length; i += size) out.push(...parser.push(text.slice(i, i + size)))
  out.push(...parser.end())
  return out
}

const NASTY = 'id,note\r\n1,"a,b"\n2,"say ""hi"""\n3,"two\nlines"\r\n4,\n5,"""quoted"""\n6,Müller\n'
const NASTY_RECORDS = [
  ['id', 'note'],
  ['1', 'a,b'],
  ['2', 'say "hi"'],
  ['3', 'two\nlines'],
  ['4', ''],
  ['5', '"quoted"'],
  ['6', 'Müller'],
]

describe('CsvParser', () => {
  it('handles quoting, escaped quotes, embedded newlines, CRLF and empty fields', () => {
    expect(parseCsv(NASTY)).toEqual(NASTY_RECORDS)
  })

  it('gives the same result for every chunk size, including 1 char at a time', () => {
    for (const size of [1, 2, 3, 5, 7, 16, 1000]) {
      expect(parseInChunks(NASTY, size), `chunk size ${size}`).toEqual(NASTY_RECORDS)
    }
  })

  it('does not end a record on a CR split from its LF', () => {
    const parser = new CsvParser()
    expect(parser.push('a,b\r')).toEqual([])
    expect(parser.push('\nc,d\r\n')).toEqual([['a', 'b'], ['c', 'd']])
  })

  it('flushes a last record without a trailing newline, and keeps a trailing empty field', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']])
    expect(parseCsv('a,b\n1,')).toEqual([['a', 'b'], ['1', '']])
  })

  it('skips blank lines and counts records', () => {
    const parser = new CsvParser()
    expect([...parser.push('a\n\n\nb\n'), ...parser.end()]).toEqual([['a'], ['b']])
    expect(parser.recordCount).toBe(2)
  })

  it('reports malformed input with the record number', () => {
    expect(() => parseCsv('a\n"open')).toThrow(CsvParseError)
    expect(() => parseCsv('a\n"open')).toThrow(/Record 2: unclosed/)
    expect(() => parseCsv('a\nb"c')).toThrow(/Record 2: quote inside/)
    expect(() => parseCsv('a\n"b"c')).toThrow(/Record 2: unexpected character/)
  })

  it('refuses to buffer a runaway record forever', () => {
    const parser = new CsvParser({ maxRecordChars: 100 })
    parser.push('"')
    expect(() => {
      for (let i = 0; i < 20; i++) parser.push('x'.repeat(10))
    }).toThrow(/longer than 100 characters/)
  })
})
