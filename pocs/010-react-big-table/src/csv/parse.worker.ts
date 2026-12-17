/**
 * Fetches and parses the CSV off the main thread, posting throttled progress
 * and finally the typed rows. It then keeps the rows and answers sort and
 * filter queries with index lists, so the rows cross the thread boundary once.
 *
 * One file per worker: the main thread cancels or restarts by terminating
 * the worker, which also aborts the in-flight fetch.
 */
import { QueryEngine } from '../query/engine.ts'
import { loadRows } from './load.ts'
import type { QueryRequest, WorkerMessage, WorkerRequest } from './protocol.ts'

// Typed as the small part of DedicatedWorkerGlobalScope we use, so the app
// tsconfig does not need the WebWorker lib (it conflicts with DOM).
interface WorkerScope {
  postMessage(message: WorkerMessage, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
}
const scope = self as unknown as WorkerScope

let engine: QueryEngine | null = null
/** Only the newest query is worth running; older ones queued behind a slow sort are skipped. */
let pending: QueryRequest | null = null

async function parse(url: string): Promise<void> {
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
  engine = new QueryEngine(rows)
  scope.postMessage({ type: 'done', rows, bytes, ms: performance.now() - started })
}

function runPending(): void {
  const req = pending
  pending = null
  if (!req) return
  if (!engine) {
    scope.postMessage({ type: 'error', message: 'Query received before the rows were parsed' })
    return
  }
  const started = performance.now()
  const indices = engine.run(req.query)
  scope.postMessage({ type: 'view', id: req.id, indices, ms: performance.now() - started }, [indices.buffer])
}

scope.onmessage = (event) => {
  const msg = event.data
  if (msg.type === 'parse') {
    parse(msg.url).catch((err: unknown) => {
      scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    })
  } else if (msg.type === 'query') {
    // Defer to a later task, so newer queries that are already queued usually replace this one first.
    const scheduled = pending !== null
    pending = msg
    if (!scheduled) setTimeout(runPending, 0)
  }
}
