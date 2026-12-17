import { useCallback, useEffect, useRef, useState } from 'react'
import type { Row } from '../data/schema.ts'
import { EMPTY_QUERY, type Query } from '../query/engine.ts'
import type { QueryRequest, WorkerMessage, WorkerRequest } from './protocol.ts'

export type ParseState =
  | { status: 'idle' }
  | { status: 'parsing'; bytes: number; totalBytes: number | null; rows: number }
  | { status: 'done'; rows: Row[]; bytes: number; ms: number }
  | { status: 'error'; message: string }

export interface ViewState {
  /** The query the user asked for most recently. */
  query: Query
  /** Row indices for the last answered query; null means file order (nothing asked yet). */
  indices: Uint32Array | null
  /** Worker time for the last answered query. */
  ms: number | null
  /** True while a newer query than `indices` reflects is in the worker. */
  pending: boolean
}

const INITIAL_VIEW: ViewState = { query: EMPTY_QUERY, indices: null, ms: null, pending: false }

const sameQuery = (a: Query, b: Query) =>
  a.filter.trim() === b.filter.trim() &&
  a.filterColumn === b.filterColumn &&
  a.sort?.key === b.sort?.key &&
  a.sort?.dir === b.sort?.dir

/** Typed postMessage, so a request that does not match the protocol fails to compile. */
const post = (worker: Worker, msg: WorkerRequest) => worker.postMessage(msg)

/**
 * Runs parse.worker.ts for one URL at a time. After parsing, the same worker
 * keeps the rows and answers sort and filter queries. Starting again or
 * cancelling terminates the current worker, so a stale job can never
 * overwrite state, and query ids make sure only the latest result is shown.
 */
export function useCsvWorker() {
  const [state, setState] = useState<ParseState>({ status: 'idle' })
  const [view, setView] = useState<ViewState>(INITIAL_VIEW)
  const workerRef = useRef<Worker | null>(null)
  const lastQueryId = useRef(0)
  /** Latest requested query, read synchronously so `update` can stay a stable callback. */
  const queryRef = useRef<Query>(EMPTY_QUERY)

  const stop = useCallback(() => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [])

  const start = useCallback(
    (url: string) => {
      stop()
      const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' })
      workerRef.current = worker
      lastQueryId.current = 0
      queryRef.current = EMPTY_QUERY
      setState({ status: 'parsing', bytes: 0, totalBytes: null, rows: 0 })
      setView(INITIAL_VIEW)

      worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
        const msg = event.data
        if (msg.type === 'progress') {
          setState({ status: 'parsing', bytes: msg.bytes, totalBytes: msg.totalBytes, rows: msg.rows })
        } else if (msg.type === 'done') {
          // The worker stays alive: it owns the rows for sorting and filtering.
          setState({ status: 'done', rows: msg.rows, bytes: msg.bytes, ms: msg.ms })
        } else if (msg.type === 'view') {
          if (msg.id !== lastQueryId.current) return
          setView((v) => ({ ...v, indices: msg.indices, ms: msg.ms, pending: false }))
        } else {
          setState({ status: 'error', message: msg.message })
          stop()
        }
      }
      worker.onerror = (event) => {
        event.preventDefault()
        setState({ status: 'error', message: event.message || 'Worker failed' })
        stop()
      }
      post(worker, { type: 'parse', url })
    },
    [stop],
  )

  /**
   * Merges `patch` into the current query and asks the worker for the new
   * order. The current order stays on screen until the answer arrives.
   */
  const update = useCallback((patch: Partial<Query>) => {
    const worker = workerRef.current
    const prev = queryRef.current
    const next = { ...prev, ...patch }
    if (!worker || sameQuery(prev, next)) return
    queryRef.current = next
    const id = ++lastQueryId.current
    setView((v) => ({ ...v, query: next, pending: true }))
    post(worker, { type: 'query', id, query: next } satisfies QueryRequest)
  }, [])

  const cancel = useCallback(() => {
    stop()
    setState({ status: 'idle' })
    queryRef.current = EMPTY_QUERY
    setView(INITIAL_VIEW)
  }, [stop])

  useEffect(() => stop, [stop])

  return { state, view, start, cancel, update }
}
