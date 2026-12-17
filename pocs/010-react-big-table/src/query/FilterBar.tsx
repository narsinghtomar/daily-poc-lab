import { useEffect, useState } from 'react'
import type { Column } from '../data/schema.ts'
import { COLUMN_DEFS } from '../table/columns.ts'

/** Typing pauses shorter than this do not send a query; the worker is fast, but not free. */
const DEBOUNCE_MS = 150

interface Props {
  column: Column | null
  onFilter: (text: string) => void
  onColumn: (column: Column | null) => void
}

/**
 * Filter text box and column picker. The text is debounced here; the worker
 * also drops queries that were superseded while it was busy.
 */
export function FilterBar({ column, onFilter, onColumn }: Props) {
  const [text, setText] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => onFilter(text), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [text, onFilter])

  return (
    <div className="filter-bar" role="search">
      <input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Filter rows"
        aria-label="Filter rows"
      />
      <select
        value={column ?? ''}
        onChange={(e) => onColumn((e.target.value || null) as Column | null)}
        aria-label="Filter column"
      >
        <option value="">All columns</option>
        {COLUMN_DEFS.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
    </div>
  )
}
