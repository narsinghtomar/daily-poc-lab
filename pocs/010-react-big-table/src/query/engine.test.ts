import { describe, expect, it } from 'vitest'
import { makeRow, mulberry32 } from '../../scripts/fixture.ts'
import type { Row } from '../data/schema.ts'
import { EMPTY_QUERY, QueryEngine, nextSort, type Query } from './engine.ts'

const base: Row = {
  id: 0,
  name: '',
  email: '',
  city: '',
  country: '',
  department: '',
  salary: 0,
  joined: '2020-01-01',
  active: true,
  score: 0,
  notes: '',
}
const row = (r: Partial<Row>): Row => ({ ...base, ...r })
const q = (over: Partial<Query>): Query => ({ ...EMPTY_QUERY, ...over })
const ids = (engine: QueryEngine, query: Query) => Array.from(engine.run(query), (i) => engine.rows[i].id)

const small = [
  row({ id: 1, name: 'Émile Zola', city: 'Paris', salary: 90_000, score: 50, active: true }),
  row({ id: 2, name: 'ada Lovelace', city: 'London', salary: 120_000, score: 99.5, active: false }),
  row({ id: 3, name: 'Bob', city: 'Paris', salary: 90_000, score: 10, notes: 'Moved teams\nin Q2', active: true }),
  row({ id: 4, name: 'Zed', city: 'Lyon', salary: 55_000, score: 50, active: false }),
]

describe('QueryEngine', () => {
  it('returns file order for the empty query', () => {
    expect(ids(new QueryEngine(small), EMPTY_QUERY)).toEqual([1, 2, 3, 4])
  })

  it('sorts numbers numerically and keeps ties in file order in both directions', () => {
    const e = new QueryEngine(small)
    expect(ids(e, q({ sort: { key: 'salary', dir: 'asc' } }))).toEqual([4, 1, 3, 2])
    expect(ids(e, q({ sort: { key: 'salary', dir: 'desc' } }))).toEqual([2, 1, 3, 4])
    expect(ids(e, q({ sort: { key: 'score', dir: 'desc' } }))).toEqual([2, 1, 4, 3])
  })

  it('sorts text case- and accent-insensitively', () => {
    const e = new QueryEngine(small)
    expect(ids(e, q({ sort: { key: 'name', dir: 'asc' } }))).toEqual([2, 3, 1, 4])
  })

  it('sorts booleans false first ascending', () => {
    const e = new QueryEngine(small)
    expect(ids(e, q({ sort: { key: 'active', dir: 'asc' } }))).toEqual([2, 4, 1, 3])
  })

  it('filters case-insensitively on the displayed text of any column', () => {
    const e = new QueryEngine(small)
    expect(ids(e, q({ filter: 'PARIS' }))).toEqual([1, 3])
    // Salaries are shown grouped, so the filter matches "120,000", not "120000".
    expect(ids(e, q({ filter: '120,000' }))).toEqual([2])
    // Notes are shown on one line, so a filter can span the original newline.
    expect(ids(e, q({ filter: 'teams in' }))).toEqual([3])
    expect(ids(e, q({ filter: '   ' }))).toEqual([1, 2, 3, 4])
    expect(ids(e, q({ filter: 'nowhere' }))).toEqual([])
  })

  it('limits the filter to one column when asked', () => {
    const e = new QueryEngine(small)
    expect(ids(e, q({ filter: 'no' }))).toEqual([2, 4]) // Active column shows "No"
    expect(ids(e, q({ filter: 'no', filterColumn: 'active' }))).toEqual([2, 4])
    expect(ids(e, q({ filter: 'no', filterColumn: 'name' }))).toEqual([])
  })

  it('does not match across column boundaries', () => {
    const e = new QueryEngine([row({ id: 1, name: 'ab', email: 'cd' })])
    expect(ids(e, q({ filter: 'abcd' }))).toEqual([])
    expect(ids(e, q({ filter: 'ab cd' }))).toEqual([])
  })

  it('combines filter and sort', () => {
    const e = new QueryEngine(small)
    expect(ids(e, q({ filter: 'paris', sort: { key: 'score', dir: 'asc' } }))).toEqual([3, 1])
  })

  it('returns a fresh array each time, so callers can transfer it without breaking the cache', () => {
    const e = new QueryEngine(small)
    const query = q({ sort: { key: 'city', dir: 'asc' } })
    const first = e.run(query)
    first.fill(0)
    expect(ids(e, query)).toEqual([2, 4, 1, 3])
  })

  it('matches a naive sort and filter on generated rows', () => {
    const rand = mulberry32(7)
    const rows = Array.from({ length: 5000 }, (_, i) => makeRow(i + 1, rand))
    const e = new QueryEngine(rows)
    const got = ids(e, q({ filter: 'eng', filterColumn: 'department', sort: { key: 'salary', dir: 'desc' } }))
    const want = rows
      .filter((r) => r.department.toLowerCase().includes('eng'))
      .sort((a, b) => b.salary - a.salary || a.id - b.id)
      .map((r) => r.id)
    expect(want.length).toBeGreaterThan(0)
    expect(got).toEqual(want)
  })
})

describe('nextSort', () => {
  it('cycles asc, desc, off, and restarts at asc on a new column', () => {
    const asc = nextSort(null, 'name')
    expect(asc).toEqual({ key: 'name', dir: 'asc' })
    const desc = nextSort(asc, 'name')
    expect(desc).toEqual({ key: 'name', dir: 'desc' })
    expect(nextSort(desc, 'name')).toBeNull()
    expect(nextSort(desc, 'salary')).toEqual({ key: 'salary', dir: 'asc' })
  })
})
