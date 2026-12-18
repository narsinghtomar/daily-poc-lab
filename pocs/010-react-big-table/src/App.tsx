import { useCallback, useEffect, useState } from 'react'
import { PlainTable } from './baseline/PlainTable.tsx'
import { useMainThreadCsv } from './baseline/useMainThreadCsv.ts'
import { useCsvWorker, type ParseState, type ViewState } from './csv/useCsvWorker.ts'
import { COLUMNS, FIXTURE_ROWS, FIXTURE_URL, type Column } from './data/schema.ts'
import { FilterBar } from './query/FilterBar.tsx'
import { nextSort } from './query/engine.ts'
import { BlockingPanel } from './perf/BlockingPanel.tsx'
import { isBaseline, readMode } from './perf/mode.ts'
import { VirtualTable } from './table/VirtualTable.tsx'

/** Read once: switching mode means loading a different URL, so the hook choice never changes at runtime. */
const MODE = readMode(window.location.search)
const useCsv = MODE.thread === 'main' ? useMainThreadCsv : useCsvWorker
const THREAD_LABEL = MODE.thread === 'main' ? 'on the main thread' : 'in a Web Worker'

type FixtureState =
  | { status: 'checking' }
  | { status: 'ready'; bytes: number | null }
  | { status: 'missing' }

/** Checks the fixture is being served without downloading it (HEAD request). */
function useFixture(): FixtureState {
  const [state, setState] = useState<FixtureState>({ status: 'checking' })
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(FIXTURE_URL, { method: 'HEAD', signal: ctrl.signal })
      .then((res) => {
        // Vite's SPA fallback answers unknown paths with index.html, so check the type too.
        const isCsv = res.headers.get('content-type')?.includes('csv') ?? false
        if (!res.ok || !isCsv) return setState({ status: 'missing' })
        const len = res.headers.get('content-length')
        setState({ status: 'ready', bytes: len ? Number(len) : null })
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) {
          console.error(err)
          setState({ status: 'missing' })
        }
      })
    return () => ctrl.abort()
  }, [])
  return state
}

const formatMb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

function ParsePanel({ state }: { state: ParseState }) {
  if (state.status === 'idle') return <p className="muted">Fetches and parses the CSV {THREAD_LABEL}.</p>
  if (state.status === 'error') return <p className="warn">Parse failed: {state.message}</p>
  if (state.status === 'parsing') {
    const { bytes, totalBytes, rows } = state
    return (
      <>
        {/* No value attribute means an indeterminate bar when the size is unknown. */}
        <progress max={totalBytes ?? undefined} value={totalBytes ? bytes : undefined} aria-label="Parse progress" />
        <p>
          {formatMb(bytes)}
          {totalBytes !== null && <> of {formatMb(totalBytes)} ({Math.round((bytes / totalBytes) * 100)}%)</>} ·{' '}
          {rows.toLocaleString()} rows
        </p>
      </>
    )
  }
  return (
    <p>
      Parsed {state.rows.length.toLocaleString()} rows ({formatMb(state.bytes)}) in {Math.round(state.ms)} ms{' '}
      {THREAD_LABEL}.
    </p>
  )
}

function ViewStatus({ view, total }: { view: ViewState; total: number }) {
  if (view.pending) return <p className="muted">Sorting and filtering {THREAD_LABEL}…</p>
  if (!view.indices || view.ms === null) return <p className="muted">Click a column header to sort.</p>
  const shown = view.indices.length
  return (
    <p className="muted">
      {shown === total ? `All ${total.toLocaleString()} rows` : `${shown.toLocaleString()} of ${total.toLocaleString()} rows match`}{' '}
      · {Math.round(view.ms)} ms {THREAD_LABEL}
    </p>
  )
}

export default function App() {
  const fixture = useFixture()
  const { state: parse, view, start, cancel, update } = useCsv()
  const onFilter = useCallback((filter: string) => update({ filter }), [update])
  const onColumn = useCallback((filterColumn: Column | null) => update({ filterColumn }), [update])
  const onSort = useCallback((key: Column) => update({ sort: nextSort(view.query.sort, key) }), [update, view.query.sort])
  return (
    <main>
      <h1>100k-row table</h1>
      <p className="lead">
        Virtualized rendering and off-main-thread CSV parsing for {FIXTURE_ROWS.toLocaleString()} rows.
      </p>
      {isBaseline(MODE) && (
        <p className="warn mode">
          Baseline mode: {MODE.thread === 'main' ? 'parse, sort and filter on the main thread' : 'worker parsing'},{' '}
          {MODE.render === 'plain' ? 'every row in the DOM' : 'virtualized table'}. <a href="/">Back to the app</a>
        </p>
      )}

      <section aria-live="polite" className="card">
        <h2>Fixture</h2>
        {fixture.status === 'checking' && <p>Checking {FIXTURE_URL}…</p>}
        {fixture.status === 'missing' && (
          <p className="warn">
            Not found. Run <code>yarn fixture</code> and reload.
          </p>
        )}
        {fixture.status === 'ready' && (
          <p>
            <code>{FIXTURE_URL}</code> is served
            {fixture.bytes !== null && <> ({formatMb(fixture.bytes)})</>}.
          </p>
        )}
        <p className="muted">Columns: {COLUMNS.join(', ')}</p>
      </section>

      <section className="card">
        <h2>Parse</h2>
        <div className="actions">
          <button type="button" disabled={fixture.status !== 'ready'} onClick={() => start(FIXTURE_URL)}>
            {parse.status === 'parsing' ? 'Restart' : MODE.thread === 'main' ? 'Parse on main thread' : 'Parse in worker'}
          </button>
          {parse.status === 'parsing' && (
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          )}
        </div>
        <div aria-live="polite">
          <ParsePanel state={parse} />
        </div>
        {/* Outside the live region: scrolling swaps rows, which must not be announced. */}
        {parse.status === 'done' && (
          <>
            <FilterBar column={view.query.filterColumn} onFilter={onFilter} onColumn={onColumn} />
            <div aria-live="polite">
              <ViewStatus view={view} total={parse.rows.length} />
            </div>
            {MODE.render === 'plain' ? (
              <PlainTable rows={parse.rows} indices={view.indices} sort={view.query.sort} onSort={onSort} />
            ) : (
              <VirtualTable
                rows={parse.rows}
                indices={view.indices}
                sort={view.query.sort}
                onSort={onSort}
                label={`${parse.rows.length.toLocaleString()} parsed rows`}
              />
            )}
          </>
        )}
      </section>

      <section className="card blocking">
        <h2>Main-thread blocking</h2>
        <p className="muted">
          Tasks over 50 ms on the main thread since the last parse or query. Blocking time counts the part of each task
          beyond 50 ms, as Total Blocking Time does.
        </p>
        <BlockingPanel resetKey={`${parse.status}:${view.query.sort?.key}:${view.query.sort?.dir}:${view.query.filter}:${view.query.filterColumn}`} />
        <p className="muted mode">
          Compare with <a href="/?baseline">main-thread parsing</a>, <a href="/?render=plain">no virtualization</a> or{' '}
          <a href="/?baseline&render=plain">both</a>.
        </p>
      </section>
    </main>
  )
}
