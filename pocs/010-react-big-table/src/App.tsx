import { useEffect, useState } from 'react'
import { useCsvWorker, type ParseState } from './csv/useCsvWorker.ts'
import { COLUMNS, FIXTURE_ROWS, FIXTURE_URL } from './data/schema.ts'
import { VirtualTable } from './table/VirtualTable.tsx'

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
  if (state.status === 'idle') return <p className="muted">Fetches and parses the CSV in a Web Worker.</p>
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
      Parsed {state.rows.length.toLocaleString()} rows ({formatMb(state.bytes)}) in {Math.round(state.ms)} ms, off the
      main thread.
    </p>
  )
}

export default function App() {
  const fixture = useFixture()
  const { state: parse, start, cancel } = useCsvWorker()
  return (
    <main>
      <h1>100k-row table</h1>
      <p className="lead">
        Virtualized rendering and off-main-thread CSV parsing for {FIXTURE_ROWS.toLocaleString()} rows.
      </p>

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
            {parse.status === 'parsing' ? 'Restart' : 'Parse in worker'}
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
          <VirtualTable rows={parse.rows} label={`${parse.rows.length.toLocaleString()} parsed rows`} />
        )}
      </section>
    </main>
  )
}
