import { useCallback, useRef, useState } from 'react'
import type { ParseState, ViewState } from '../csv/useCsvWorker.ts'
import { EMPTY_QUERY, QueryEngine, type Query } from '../query/engine.ts'
import { parseRowsSync } from './parseText.ts'

const INITIAL_VIEW: ViewState = { query: EMPTY_QUERY, indices: null, ms: null, pending: false }

/**
 * The "before" baseline for blocking measurements, with the same interface as
 * `useCsvWorker`: download the whole file, parse it in one go and sort and
 * filter synchronously, all on the main thread. Only used with `?baseline`;
 * it exists so the numbers in the README can be reproduced.
 */
export function useMainThreadCsv() {
  const [state, setState] = useState<ParseState>({ status: 'idle' })
  const [view, setView] = useState<ViewState>(INITIAL_VIEW)
  const engineRef = useRef<QueryEngine | null>(null)
  const queryRef = useRef<Query>(EMPTY_QUERY)
  /** Bumped by start and cancel, so a download that finishes late is ignored. */
  const jobRef = useRef(0)

  const start = useCallback((url: string) => {
    const job = ++jobRef.current
    engineRef.current = null
    queryRef.current = EMPTY_QUERY
    setView(INITIAL_VIEW)
    setState({ status: 'parsing', bytes: 0, totalBytes: null, rows: 0 })
    const started = performance.now()
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`)
        const buf = await res.arrayBuffer()
        if (job !== jobRef.current) return
        const rows = parseRowsSync(new TextDecoder('utf-8', { fatal: true }).decode(buf))
        engineRef.current = new QueryEngine(rows)
        setState({ status: 'done', rows, bytes: buf.byteLength, ms: performance.now() - started })
      })
      .catch((err: unknown) => {
        if (job === jobRef.current) setState({ status: 'error', message: err instanceof Error ? err.message : String(err) })
      })
  }, [])

  const update = useCallback((patch: Partial<Query>) => {
    const engine = engineRef.current
    if (!engine) return
    const next = { ...queryRef.current, ...patch }
    queryRef.current = next
    const started = performance.now()
    const indices = engine.run(next)
    setView({ query: next, indices, ms: performance.now() - started, pending: false })
  }, [])

  const cancel = useCallback(() => {
    jobRef.current++
    engineRef.current = null
    queryRef.current = EMPTY_QUERY
    setState({ status: 'idle' })
    setView(INITIAL_VIEW)
  }, [])

  return { state, view, start, cancel, update }
}
