/**
 * Fetches and parses the CSV off the main thread, posting throttled progress
 * and finally the typed rows. One job per worker: the main thread cancels by
 * terminating the worker, which also aborts the in-flight fetch.
 */
import { loadRows } from './load.ts'
import type { ParseRequest, WorkerMessage } from './protocol.ts'

// Typed as the small part of DedicatedWorkerGlobalScope we use, so the app
// tsconfig does not need the WebWorker lib (it conflicts with DOM).
interface WorkerScope {
  postMessage(message: WorkerMessage): void
  onmessage: ((event: MessageEvent<ParseRequest>) => void) | null
}
const scope = self as unknown as WorkerScope

async function run(url: string): Promise<void> {
  const started = performance.now()
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`)
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('csv')) throw new Error(`GET ${url} returned ${type || 'no content type'}, not CSV`)

  // Content-Length describes the encoded body; if the server compressed it, the byte counts will not match.
  const len = res.headers.get('content-length')
  const totalBytes = len && !res.headers.get('content-encoding') ? Number(len) : null

  const { rows, bytes } = await loadRows(res.body, {
    onProgress: (p) => scope.postMessage({ type: 'progress', bytes: p.bytes, rows: p.rows, totalBytes }),
  })
  scope.postMessage({ type: 'done', rows, bytes, ms: performance.now() - started })
}

scope.onmessage = (event) => {
  if (event.data.type !== 'parse') return
  run(event.data.url).catch((err: unknown) => {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  })
}
