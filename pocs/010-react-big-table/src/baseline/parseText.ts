import type { Row } from '../data/schema.ts'
import { parseCsv } from '../csv/parser.ts'
import { assertHeader, toRow } from '../csv/rows.ts'

/**
 * The naive "before" version: the whole file as one string, parsed in one
 * synchronous call. Same parser and row conversion as the worker path, so a
 * before/after comparison measures where the work runs, not different code.
 */
export function parseRowsSync(text: string): Row[] {
  const [header, ...records] = parseCsv(text)
  if (!header) throw new Error('CSV is empty')
  assertHeader(header)
  // Header is record 1, so data record i is record i + 2.
  return records.map((fields, i) => toRow(fields, i + 2))
}
