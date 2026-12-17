import type { Row } from '../data/schema.ts'
import type { Query } from '../query/engine.ts'

/** Messages between the main thread and parse.worker.ts. */

export interface ParseRequest {
  type: 'parse'
  url: string
}

/** Sort and filter the rows the worker already holds. Only valid after `done`. */
export interface QueryRequest {
  type: 'query'
  /** Increasing per worker; the main thread ignores results for anything but the latest id. */
  id: number
  query: Query
}

export type WorkerRequest = ParseRequest | QueryRequest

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

export interface QueryResult {
  type: 'view'
  id: number
  /** Indices into the rows from `done`, in display order. Transferred, not copied. */
  indices: Uint32Array
  /** Time spent sorting and filtering inside the worker. */
  ms: number
}

export type WorkerMessage = ParseProgress | ParseDone | ParseFailed | QueryResult
