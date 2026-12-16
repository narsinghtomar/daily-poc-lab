import { describe, expect, it } from 'vitest'
import { COLUMNS, type Row } from '../data/schema.ts'
import { COLUMN_DEFS, HEADER_HEIGHT, ROW_HEIGHT, gridTemplate, singleLine, totalWidth, visibleRows } from './columns.ts'

const row: Row = {
  id: 42,
  name: 'Zoë Müller',
  email: 'zoe@example.com',
  city: 'Berlin',
  country: 'Germany',
  department: 'Finance',
  salary: 123456,
  joined: '2021-03-04',
  active: false,
  score: 87,
  notes: 'line one\nline two, "quoted"',
}

const cells = (r: Row) => Object.fromEntries(COLUMN_DEFS.map((d) => [d.key, d.format(r)]))

describe('COLUMN_DEFS', () => {
  it('covers every schema column once, in CSV order', () => {
    expect(COLUMN_DEFS.map((d) => d.key)).toEqual([...COLUMNS])
  })

  it('formats a row for display', () => {
    expect(cells(row)).toEqual({
      id: '42',
      name: 'Zoë Müller',
      email: 'zoe@example.com',
      city: 'Berlin',
      country: 'Germany',
      department: 'Finance',
      salary: '123,456',
      joined: '2021-03-04',
      active: 'No',
      score: '87.0',
      notes: 'line one line two, "quoted"',
    })
  })

  it('right-aligns numeric columns only', () => {
    const end = COLUMN_DEFS.filter((d) => d.align === 'end').map((d) => d.key)
    expect(end).toEqual(['id', 'salary', 'score'])
  })
})

describe('layout helpers', () => {
  it('builds one grid track per column and sums the widths', () => {
    const defs = COLUMN_DEFS.slice(0, 3)
    expect(gridTemplate(defs)).toBe('80px 180px 260px')
    expect(totalWidth(defs)).toBe(520)
  })

  it('collapses CR, LF and CRLF with surrounding spaces into one space', () => {
    expect(singleLine('a \r\n b\nc\r d')).toBe('a b c d')
    expect(singleLine('no breaks')).toBe('no breaks')
  })
})

describe('visibleRows', () => {
  const body = 10 * ROW_HEIGHT
  const viewport = HEADER_HEIGHT + body

  it('shows exactly the rows that fit under the header at the top', () => {
    expect(visibleRows(0, viewport, 1000)).toEqual([0, 9])
  })

  it('counts partly visible rows at both edges, but not rows hidden by the header', () => {
    // Half a row scrolled under the header: row 0 is still partly visible, row 10 appears at the bottom.
    expect(visibleRows(ROW_HEIGHT / 2, viewport, 1000)).toEqual([0, 10])
    expect(visibleRows(ROW_HEIGHT, viewport, 1000)).toEqual([1, 10])
  })

  it('clamps to the last row when scrolled to the end', () => {
    const maxScroll = HEADER_HEIGHT + 1000 * ROW_HEIGHT - viewport
    expect(visibleRows(maxScroll, viewport, 1000)).toEqual([990, 999])
  })

  it('handles fewer rows than the viewport, empty data and a collapsed viewport', () => {
    expect(visibleRows(0, viewport, 3)).toEqual([0, 2])
    expect(visibleRows(0, viewport, 0)).toBeNull()
    expect(visibleRows(0, HEADER_HEIGHT, 10)).toBeNull()
  })
})
