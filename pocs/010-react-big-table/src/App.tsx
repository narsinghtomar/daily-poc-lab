import { useEffect, useState } from 'react'
import { COLUMNS, FIXTURE_ROWS, FIXTURE_URL } from './data/schema.ts'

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

export default function App() {
  const fixture = useFixture()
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
    </main>
  )
}
