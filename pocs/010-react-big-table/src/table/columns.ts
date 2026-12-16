import { COLUMNS, type Column, type Row } from '../data/schema.ts'

/**
 * Display config for the virtualized table. Pure data and functions, no React,
 * so layout and formatting are unit tested in Node.
 *
 * Widths are fixed: with absolutely positioned rows there is no <table> to
 * auto-size columns, and measuring 100k cells would defeat virtualization.
 */
export interface ColumnDef {
  key: Column
  label: string
  /** Pixels. */
  width: number
  align: 'start' | 'end'
  format: (row: Row) => string
}

const salaryFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const scoreFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Notes may contain a newline; a fixed-height row shows them on one line. */
export const singleLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ')

const text = (key: Column) => (row: Row) => singleLine(String(row[key]))

const SPEC: Record<Column, Omit<ColumnDef, 'key'>> = {
  id: { label: 'ID', width: 80, align: 'end', format: (r) => String(r.id) },
  name: { label: 'Name', width: 180, align: 'start', format: text('name') },
  email: { label: 'Email', width: 260, align: 'start', format: text('email') },
  city: { label: 'City', width: 130, align: 'start', format: text('city') },
  country: { label: 'Country', width: 130, align: 'start', format: text('country') },
  department: { label: 'Department', width: 130, align: 'start', format: text('department') },
  salary: { label: 'Salary', width: 100, align: 'end', format: (r) => salaryFormat.format(r.salary) },
  joined: { label: 'Joined', width: 110, align: 'start', format: text('joined') },
  active: { label: 'Active', width: 70, align: 'start', format: (r) => (r.active ? 'Yes' : 'No') },
  score: { label: 'Score', width: 80, align: 'end', format: (r) => scoreFormat.format(r.score) },
  notes: { label: 'Notes', width: 320, align: 'start', format: text('notes') },
}

/** In schema order, so the table always matches the CSV header. */
export const COLUMN_DEFS: readonly ColumnDef[] = COLUMNS.map((key) => ({ key, ...SPEC[key] }))

/** One CSS grid template shared by the header and every row, so they cannot drift apart. */
export const gridTemplate = (defs: readonly ColumnDef[]) => defs.map((d) => `${d.width}px`).join(' ')

export const totalWidth = (defs: readonly ColumnDef[]) => defs.reduce((sum, d) => sum + d.width, 0)

/** Fixed row height in px; must match the CSS so estimates are exact and nothing is measured. */
export const ROW_HEIGHT = 32

/** Header height in px; rows start this far down the scroll element. */
export const HEADER_HEIGHT = 36

/**
 * 0-based [first, last] rows at least partly visible below the sticky header,
 * or null when nothing is. The virtualizer's own range also counts rows hidden
 * under the header (it has to render them), so the status line uses this.
 */
export function visibleRows(scrollTop: number, viewportHeight: number, count: number): [number, number] | null {
  if (count === 0 || viewportHeight <= HEADER_HEIGHT) return null
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT))
  const last = Math.min(count - 1, Math.ceil((scrollTop + viewportHeight - HEADER_HEIGHT) / ROW_HEIGHT) - 1)
  return first <= last ? [first, last] : null
}
