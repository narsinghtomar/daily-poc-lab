import type { Row } from '../data/schema.ts'

/** Messages between the main thread and parse.worker.ts. */

export interface ParseRequest {
  type: 'parse'
  url: string
}

export interface ParseProgress {
  type: 'progress'
  /** Bytes read from the network so far. */
  bytes: number
  /** From Content-Length; null when the server did not send it (or compressed the body). */
  totalBytes: number | null
  rows: number
}

export interface ParseDone {
  type: 'done'
  rows: Row[]
  bytes: number
  /** Time spent inside the worker: fetch, decode, parse and convert. */
  ms: number
}

export interface ParseFailed {
  type: 'error'
  message: string
}

export type WorkerMessage = ParseProgress | ParseDone | ParseFailed
