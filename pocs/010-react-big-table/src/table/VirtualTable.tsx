import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useRef } from 'react'
import type { Column, Row } from '../data/schema.ts'
import type { SortSpec } from '../query/engine.ts'
import { COLUMN_DEFS, HEADER_HEIGHT, ROW_HEIGHT, gridTemplate, totalWidth, visibleRows } from './columns.ts'

const TEMPLATE = gridTemplate(COLUMN_DEFS)
const WIDTH = totalWidth(COLUMN_DEFS)
/** Rows rendered above and below the viewport, so fast scrolling does not flash blank space. */
const OVERSCAN = 10

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

interface Props {
  rows: readonly Row[]
  /** Display order as indices into `rows` (sorted and filtered in the worker); null shows `rows` as is. */
  indices: Uint32Array | null
  sort: SortSpec | null
  onSort: (key: Column) => void
  label: string
}

/**
 * Renders only the rows in view (plus overscan) out of `rows`. One element
 * scrolls on both axes; the header is `position: sticky` inside it, so it stays
 * on top vertically and moves with the columns horizontally without any
 * scroll syncing in JS.
 */
export function VirtualTable({ rows, indices, sort, onSort, label }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const count = indices ? indices.length : rows.length
  const rowAt = (i: number) => rows[indices ? indices[i] : i]
  // The virtualizer re-renders this component on scroll by design; this app does not use the React Compiler.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    // The sticky header is in the same scroll element, above the first row.
    scrollMargin: HEADER_HEIGHT,
    getItemKey: (index) => rowAt(index).id,
  })

  // A new order or filter starts from the top; staying at row 50,000 of a different list means nothing.
  useEffect(() => {
    virtualizer.scrollToOffset(0)
  }, [indices, virtualizer])

  const items = virtualizer.getVirtualItems()
  const visible = visibleRows(virtualizer.scrollOffset ?? 0, virtualizer.scrollRect?.height ?? 0, count)

  return (
    <>
      <div
        ref={scrollRef}
        className="vt-scroll"
        role="grid"
        aria-label={label}
        aria-rowcount={count + 1}
        aria-colcount={COLUMN_DEFS.length}
        // Focusable so arrow keys, Page Up/Down and Home/End scroll it.
        tabIndex={0}
      >
        <div className="vt-inner" style={{ width: WIDTH }}>
          <div className="vt-header vt-row" role="row" aria-rowindex={1} style={{ gridTemplateColumns: TEMPLATE }}>
            {COLUMN_DEFS.map((c, i) => {
              const dir = sort?.key === c.key ? sort.dir : null
              return (
                <div
                  key={c.key}
                  role="columnheader"
                  aria-colindex={i + 1}
                  aria-sort={dir ? ARIA_SORT[dir] : 'none'}
                  className={`vt-cell vt-${c.align}`}
                >
                  <button type="button" className="vt-sort" onClick={() => onSort(c.key)}>
                    {c.label}
                    <span aria-hidden="true" className="vt-arrow">
                      {dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : ''}
                    </span>
                  </button>
                </div>
              )
            })}
          </div>
          <div className="vt-body" role="rowgroup" style={{ height: virtualizer.getTotalSize() }}>
            {items.map((item) => {
              const row = rowAt(item.index)
              return (
                <div
                  key={item.key}
                  role="row"
                  aria-rowindex={item.index + 2}
                  className={`vt-row${item.index % 2 ? ' vt-odd' : ''}`}
                  style={{ gridTemplateColumns: TEMPLATE, transform: `translateY(${item.start - HEADER_HEIGHT}px)` }}
                >
                  {COLUMN_DEFS.map((c, i) => {
                    const value = c.format(row)
                    return (
                      <div
                        key={c.key}
                        role="gridcell"
                        aria-colindex={i + 1}
                        className={`vt-cell vt-${c.align}`}
                        title={value}
                      >
                        {value}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <p className="vt-status muted">
        {visible
          ? `Rows ${(visible[0] + 1).toLocaleString()}–${(visible[1] + 1).toLocaleString()} of ${count.toLocaleString()}`
          : `${count.toLocaleString()} rows`}{' '}
        · {items.length} in the DOM
      </p>
    </>
  )
}
