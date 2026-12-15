/**
 * Incremental RFC 4180 parser. Feed it text in arbitrary chunks (a quoted
 * field, a "" escape or a CRLF may be split across two chunks) and it returns
 * every record that is complete so far. Free of DOM and Node APIs, so it runs
 * in a Web Worker, the main thread or Vitest.
 */

export class CsvParseError extends Error {
  /** 1-based record number (the header is record 1). */
  readonly record: number

  constructor(message: string, record: number) {
    super(`Record ${record}: ${message}`)
    this.name = 'CsvParseError'
    this.record = record
  }
}

export interface CsvParserOptions {
  /**
   * Upper bound for one record, in characters. Guards against a stray opening
   * quote turning the rest of a large file into one "field" held in memory.
   */
  maxRecordChars?: number
}

const COMMA = 44
const QUOTE = 34
const LF = 10
const CR = 13

const INCOMPLETE = Symbol('incomplete')

export class CsvParser {
  private tail = ''
  private recordNo = 0
  private readonly maxRecordChars: number

  constructor(options: CsvParserOptions = {}) {
    this.maxRecordChars = options.maxRecordChars ?? 1_000_000
  }

  /** Records completed so far, including the header. */
  get recordCount(): number {
    return this.recordNo
  }

  /** Parses `chunk` and returns the records it completed. */
  push(chunk: string): string[][] {
    return this.parse(this.tail + chunk, false)
  }

  /** Flushes the last record (a file need not end with a newline). */
  end(): string[][] {
    const out = this.parse(this.tail, true)
    this.tail = ''
    return out
  }

  private parse(text: string, final: boolean): string[][] {
    const out: string[][] = []
    let start = 0
    while (start < text.length) {
      const next = this.readRecord(text, start, final)
      if (next === INCOMPLETE) break
      const [fields, end] = next
      start = end
      // Skip blank lines rather than reporting a one-empty-field record.
      if (fields.length === 1 && fields[0] === '') continue
      this.recordNo++
      out.push(fields)
    }
    this.tail = text.slice(start)
    if (this.tail.length > this.maxRecordChars) {
      throw new CsvParseError(`longer than ${this.maxRecordChars} characters (unclosed quote?)`, this.recordNo + 1)
    }
    return out
  }

  /** Reads one record starting at `pos`; returns its fields and the index just past its line break. */
  private readRecord(text: string, pos: number, final: boolean): [string[], number] | typeof INCOMPLETE {
    const len = text.length
    const fields: string[] = []
    for (;;) {
      if (text.charCodeAt(pos) === QUOTE) {
        let value = ''
        let from = pos + 1
        for (;;) {
          const q = text.indexOf('"', from)
          if (q === -1) {
            if (final) throw new CsvParseError('unclosed quoted field at end of input', this.recordNo + 1)
            return INCOMPLETE
          }
          // A quote as the last char may be the first half of a "" escape split across chunks.
          if (q + 1 === len && !final) return INCOMPLETE
          if (text.charCodeAt(q + 1) === QUOTE) {
            value += text.slice(from, q + 1)
            from = q + 2
            continue
          }
          value += text.slice(from, q)
          pos = q + 1
          break
        }
        fields.push(value)
      } else {
        let end = pos
        while (end < len) {
          const c = text.charCodeAt(end)
          if (c === COMMA || c === LF || c === CR) break
          if (c === QUOTE) throw new CsvParseError('quote inside an unquoted field', this.recordNo + 1)
          end++
        }
        fields.push(text.slice(pos, end))
        pos = end
      }

      if (pos === len) return final ? [fields, pos] : INCOMPLETE
      const c = text.charCodeAt(pos)
      if (c === COMMA) {
        pos++
        // A trailing comma at end of input still means one more (empty) field.
        if (pos === len && final) {
          fields.push('')
          return [fields, pos]
        }
        continue
      }
      if (c === LF) return [fields, pos + 1]
      if (c === CR) {
        if (pos + 1 === len) return final ? [fields, pos + 1] : INCOMPLETE
        return [fields, text.charCodeAt(pos + 1) === LF ? pos + 2 : pos + 1]
      }
      throw new CsvParseError('unexpected character after a closing quote', this.recordNo + 1)
    }
  }
}

/** Parses a whole string. Convenience for tests and small inputs. */
export function parseCsv(text: string, options?: CsvParserOptions): string[][] {
  const parser = new CsvParser(options)
  return [...parser.push(text), ...parser.end()]
}
