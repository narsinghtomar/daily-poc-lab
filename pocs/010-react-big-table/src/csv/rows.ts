import { COLUMNS, type Row } from '../data/schema.ts'
import { CsvParseError } from './parser.ts'

/** Throws unless the header matches the schema exactly (same names, same order). */
export function assertHeader(fields: string[]): void {
  const ok = fields.length === COLUMNS.length && COLUMNS.every((c, i) => fields[i] === c)
  if (!ok) {
    throw new CsvParseError(`unexpected header "${fields.join(',')}", expected "${COLUMNS.join(',')}"`, 1)
  }
}

function num(value: string, column: string, record: number): number {
  const n = value === '' ? Number.NaN : Number(value)
  if (!Number.isFinite(n)) throw new CsvParseError(`${column} is not a number: "${value}"`, record)
  return n
}

/**
 * Converts one data record into a typed Row. `record` is the 1-based record
 * number used in error messages. Field order is fixed by `assertHeader`.
 */
export function toRow(fields: string[], record: number): Row {
  if (fields.length !== COLUMNS.length) {
    throw new CsvParseError(`expected ${COLUMNS.length} fields, got ${fields.length}`, record)
  }
  const [id, name, email, city, country, department, salary, joined, active, score, notes] = fields
  if (active !== 'true' && active !== 'false') {
    throw new CsvParseError(`active must be true or false, got "${active}"`, record)
  }
  return {
    id: num(id, 'id', record),
    name,
    email,
    city,
    country,
    department,
    salary: num(salary, 'salary', record),
    joined,
    active: active === 'true',
    score: num(score, 'score', record),
    notes,
  }
}
