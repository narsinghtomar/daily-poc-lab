/**
 * Main-thread blocking, measured the way Lighthouse does: any task over 50 ms
 * is a long task, and only the part beyond 50 ms counts as blocking time
 * (a 70 ms task blocks for 20 ms). The sum is Total Blocking Time (TBT).
 *
 * Pure functions only, so they are unit tested in Node and reused by the
 * Playwright benchmark; the browser observer is in recorder.ts.
 */

/** Tasks longer than this are long tasks (the RAIL / Long Tasks API threshold). */
export const LONG_TASK_MS = 50

export interface TaskTiming {
  startTime: number
  duration: number
}

export interface BlockingSummary {
  /** Number of long tasks. */
  count: number
  /** Sum of (duration - 50 ms) over long tasks. */
  blockingMs: number
  /** Longest single task: the worst freeze a user could feel. */
  longestMs: number
  /** Sum of long-task durations. */
  totalMs: number
}

export const EMPTY_SUMMARY: BlockingSummary = { count: 0, blockingMs: 0, longestMs: 0, totalMs: 0 }

export function summarize(tasks: Iterable<TaskTiming>, threshold = LONG_TASK_MS): BlockingSummary {
  let count = 0
  let blockingMs = 0
  let longestMs = 0
  let totalMs = 0
  for (const t of tasks) {
    if (t.duration <= threshold) continue
    count++
    blockingMs += t.duration - threshold
    totalMs += t.duration
    longestMs = Math.max(longestMs, t.duration)
  }
  return { count, blockingMs, longestMs, totalMs }
}

/** Tasks that overlap [from, to): a measurement window around one user action. */
export function within(tasks: readonly TaskTiming[], from: number, to = Infinity): TaskTiming[] {
  return tasks.filter((t) => t.startTime + t.duration > from && t.startTime < to)
}

export const formatSummary = (s: BlockingSummary) =>
  s.count === 0
    ? 'no long tasks'
    : `${s.count} long task${s.count === 1 ? '' : 's'}, longest ${Math.round(s.longestMs)} ms, ${Math.round(s.blockingMs)} ms blocking`
