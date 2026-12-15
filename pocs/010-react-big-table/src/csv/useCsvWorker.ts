import { useCallback, useEffect, useRef, useState } from 'react'
import type { Row } from '../data/schema.ts'
import type { ParseRequest, WorkerMessage } from './protocol.ts'

export type ParseState =
  | { status: 'idle' }
  | { status: 'parsing'; bytes: number; totalBytes: number | null; rows: number }
  | { status: 'done'; rows: Row[]; bytes: number; ms: number }
  | { status: 'error'; message: string }

/**
 * Runs parse.worker.ts for one URL at a time. Starting again or cancelling
 * terminates the current worker, so a stale job can never overwrite state.
 */
export function useCsvWorker() {
  const [state, setState] = useState<ParseState>({ status: 'idle' })
  const workerRef = useRef<Worker | null>(null)

  const stop = useCallback(() => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [])

  const start = useCallback(
    (url: string) => {
      stop()
      const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' })
      workerRef.current = worker
      setState({ status: 'parsing', bytes: 0, totalBytes: null, rows: 0 })

      worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
        const msg = event.data
        if (msg.type === 'progress') {
          setState({ status: 'parsing', bytes: msg.bytes, totalBytes: msg.totalBytes, rows: msg.rows })
        } else if (msg.type === 'done') {
          setState({ status: 'done', rows: msg.rows, bytes: msg.bytes, ms: msg.ms })
          stop()
        } else {
          setState({ status: 'error', message: msg.message })
          stop()
        }
      }
      worker.onerror = (event) => {
        event.preventDefault()
        setState({ status: 'error', message: event.message || 'Worker failed to start' })
        stop()
      }
      worker.postMessage({ type: 'parse', url } satisfies ParseRequest)
    },
    [stop],
  )

  const cancel = useCallback(() => {
    stop()
    setState({ status: 'idle' })
  }, [stop])

  useEffect(() => stop, [stop])

  return { state, start, cancel }
}
