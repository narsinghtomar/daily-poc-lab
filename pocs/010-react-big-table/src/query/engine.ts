import type { Column, Row } from '../data/schema.ts'
import { COLUMN_DEFS } from '../table/columns.ts'

/**
 * Sort and filter over the parsed rows. Lives in the worker that owns the
 * data, so the main thread only ever receives a list of row indices.
 *
 * Pure TypeScript with no worker or DOM APIs, so it is unit tested in Node.
 */

export type SortDir = 'asc' | 'desc'

export interface SortSpec {
  key: Column
  dir: SortDir
}

export interface Query {
  sort: SortSpec | null
  /** Case-insensitive substring, matched against the text shown in the table. Blank means no filter. */
  filter: string
  /** Column to filter on, or null for any column. */
  filterColumn: Column | null
}

export const EMPTY_QUERY: Query = { sort: null, filter: '', filterColumn: null }

/** Header click cycle: unsorted, then ascending, then descending, then unsorted again. */
export function nextSort(current: SortSpec | null, key: Column): SortSpec | null {
  if (!current || current.key !== key) return { key, dir: 'asc' }
  return current.dir === 'asc' ? { key, dir: 'desc' } : null
}

/** Separator for the all-columns search text; cannot be typed into the filter box. */
const SEP = '\u0000'

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

/** Ascending comparison of two rows on one column. Ties are broken by the caller. */
function compareOn(key: Column): (a: Row, b: Row) => number {
  return (a, b) => {
    const x = a[key]
    const y = b[key]
    if (typeof x === 'string' && typeof y === 'string') return collator.compare(x, y)
    return Number(x) - Number(y)
  }
}

export class QueryEngine {
  readonly rows: readonly Row[]
  /** Sorted index orders, one per column and direction, built on first use. */
  readonly #orders = new Map<string, Uint32Array>()
  /** Lowercased display text per column, plus `*` for all columns joined, built on first use. */
  readonly #haystacks = new Map<Column | '*', string[]>()

  constructor(rows: readonly Row[]) {
    this.rows = rows
  }

  /** Row indices in display order for `query`. */
  run(query: Query): Uint32Array {
    const order = query.sort ? this.#order(query.sort) : null
    const needle = query.filter.trim().toLowerCase()
    const n = this.rows.length

    if (!needle) {
      if (order) return order.slice()
      const all = new Uint32Array(n)
      for (let i = 0; i < n; i++) all[i] = i
      return all
    }

    const hay = this.#haystack(query.filterColumn)
    const out = new Uint32Array(n)
    let count = 0
    for (let i = 0; i < n; i++) {
      const index = order ? order[i] : i
      if (hay[index].includes(needle)) out[count++] = index
    }
    // Copy rather than subarray, so a transferred buffer is no bigger than the result.
    return out.slice(0, count)
  }

  /** Stable: rows that compare equal keep their file order, in both directions. */
  #order({ key, dir }: SortSpec): Uint32Array {
    const cacheKey = `${key}:${dir}`
    let order = this.#orders.get(cacheKey)
    if (!order) {
      const rows = this.rows
      const cmp = compareOn(key)
      const sign = dir === 'asc' ? 1 : -1
      order = new Uint32Array(rows.length)
      for (let i = 0; i < order.length; i++) order[i] = i
      order.sort((a, b) => sign * cmp(rows[a], rows[b]) || a - b)
      this.#orders.set(cacheKey, order)
    }
    return order
  }

  #haystack(column: Column | null): string[] {
    const cacheKey = column ?? '*'
    let hay = this.#haystacks.get(cacheKey)
    if (!hay) {
      const defs = column ? COLUMN_DEFS.filter((d) => d.key === column) : COLUMN_DEFS
      hay = this.rows.map((row) => defs.map((d) => d.format(row)).join(SEP).toLowerCase())
      this.#haystacks.set(cacheKey, hay)
    }
    return hay
  }
}
