import type { Row } from '../data/schema.ts'
import { CsvParser } from './parser.ts'
import { assertHeader, toRow } from './rows.ts'

export interface LoadProgress {
  bytes: number
  rows: number
}

export interface LoadOptions {
  /** Called at most once per `progressEveryMs`, plus once at the end. */
  onProgress?: (p: LoadProgress) => void
  progressEveryMs?: number
  /** Injectable clock for tests. */
  now?: () => number
}

/**
 * Streams a UTF-8 CSV body into typed rows. Byte counts come from the raw
 * stream (before decoding), so they match Content-Length. Progress is
 * throttled: posting a message for every 64 KB chunk would flood the main
 * thread with renders it cannot show anyway.
 */
export async function loadRows(body: ReadableStream<Uint8Array>, options: LoadOptions = {}): Promise<{ rows: Row[]; bytes: number }> {
  const { onProgress, progressEveryMs = 50, now = () => performance.now() } = options
  const parser = new CsvParser()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const rows: Row[] = []
  let bytes = 0
  let headerSeen = false
  let lastReport = -Infinity

  const take = (records: string[][]) => {
    for (const fields of records) {
      if (!headerSeen) {
        assertHeader(fields)
        headerSeen = true
      } else {
        // Header is record 1, so this row is record rows.length + 2.
        rows.push(toRow(fields, rows.length + 2))
      }
    }
  }

  const reader = body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      // stream: true keeps a multi-byte character split across chunks intact.
      take(parser.push(decoder.decode(value, { stream: true })))
      const t = now()
      if (onProgress && t - lastReport >= progressEveryMs) {
        lastReport = t
        onProgress({ bytes, rows: rows.length })
      }
    }
    take(parser.push(decoder.decode()))
    take(parser.end())
  } finally {
    reader.releaseLock()
  }
  if (!headerSeen) throw new Error('CSV is empty')
  onProgress?.({ bytes, rows: rows.length })
  return { rows, bytes }
}
