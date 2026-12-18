import type { Column, Row } from '../data/schema.ts'
import type { SortSpec } from '../query/engine.ts'
import { COLUMN_DEFS, gridTemplate, totalWidth } from '../table/columns.ts'

const TEMPLATE = gridTemplate(COLUMN_DEFS)
const WIDTH = totalWidth(COLUMN_DEFS)

interface Props {
  rows: readonly Row[]
  indices: Uint32Array | null
  sort: SortSpec | null
  onSort: (key: Column) => void
}

/**
 * The "before" for virtualization: one DOM row per data row, 11 cells each.
 * Same grid and formatters as VirtualTable, so the only difference measured
 * is how many rows are mounted. Only used with `?render=plain`.
 */
export function PlainTable({ rows, indices, sort, onSort }: Props) {
  const count = indices ? indices.length : rows.length
  const body = []
  for (let i = 0; i < count; i++) {
    const row = rows[indices ? indices[i] : i]
    body.push(
      <div key={row.id} className={`vt-row${i % 2 ? ' vt-odd' : ''}`} style={{ gridTemplateColumns: TEMPLATE }}>
        {COLUMN_DEFS.map((c) => (
          <div key={c.key} className={`vt-cell vt-${c.align}`}>
            {c.format(row)}
          </div>
        ))}
      </div>,
    )
  }
  return (
    <>
      <div className="vt-scroll" aria-label={`${count.toLocaleString()} rows, not virtualized`} tabIndex={0}>
        <div className="vt-inner pt-body" style={{ width: WIDTH }}>
          <div className="vt-header vt-row" style={{ gridTemplateColumns: TEMPLATE }}>
            {COLUMN_DEFS.map((c) => (
              <div key={c.key} className={`vt-cell vt-${c.align}`}>
                <button type="button" className="vt-sort" onClick={() => onSort(c.key)}>
                  {c.label}
                  <span aria-hidden="true" className="vt-arrow">
                    {sort?.key === c.key ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                  </span>
                </button>
              </div>
            ))}
          </div>
          {body}
        </div>
      </div>
      <p className="vt-status muted">{count.toLocaleString()} rows in the DOM</p>
    </>
  )
}
