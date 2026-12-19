/**
 * Turns a Chrome trace (the JSON that DevTools' Performance panel records)
 * into per-thread task lists for one page: its main thread and its Web
 * Worker. Pure functions only, so they are tested in Node and used by the
 * profile capture script; nothing here needs a browser.
 */
import type { TaskTiming } from './blocking.ts'

/** The few fields of a trace event this module reads. Timestamps are in microseconds. */
export interface TraceEvent {
  name: string
  ph: string
  pid: number
  tid: number
  ts: number
  dur?: number
  cat?: string
  args?: { name?: string }
}

export interface TimelineMark {
  name: string
  /** Milliseconds from the timeline origin. */
  time: number
}

export interface TimelineTrack {
  name: string
  /** Top-level tasks on this thread, in ms from the timeline origin, clipped to the timeline. */
  tasks: TaskTiming[]
}

export interface Timeline {
  /** Length of the timeline in ms. */
  durationMs: number
  marks: TimelineMark[]
  tracks: TimelineTrack[]
}

const MAIN_THREAD = 'CrRendererMain'
const WORKER_THREAD = 'DedicatedWorker thread'
/** One scheduler task: the unit the Long Tasks API measures. */
const TASK_EVENT = 'RunTask'

const threadName = (events: readonly TraceEvent[], pid: number, tid: number) =>
  events.find((e) => e.ph === 'M' && e.name === 'thread_name' && e.pid === pid && e.tid === tid)?.args?.name

/** User timing marks (`performance.mark`) from the page, in trace order. */
function userMarks(events: readonly TraceEvent[]): TraceEvent[] {
  return events
    .filter((e) => e.cat?.includes('blink.user_timing') && (e.ph === 'I' || e.ph === 'R' || e.ph === 'i'))
    .sort((a, b) => a.ts - b.ts)
}

/**
 * Top-level tasks on one thread, as `{ startTime, duration }` in ms of trace
 * time. `RunTask` can nest (a task that spins a nested loop), so a task that
 * starts inside the previous one is dropped rather than counted twice.
 */
export function topLevelTasks(events: readonly TraceEvent[], pid: number, tid: number): TaskTiming[] {
  const runs = events
    .filter((e) => e.ph === 'X' && e.name === TASK_EVENT && e.pid === pid && e.tid === tid && e.dur !== undefined)
    .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0))
  const tasks: TaskTiming[] = []
  let endUs = -Infinity
  for (const e of runs) {
    if (e.ts < endUs) continue
    tasks.push({ startTime: e.ts / 1000, duration: (e.dur ?? 0) / 1000 })
    endUs = e.ts + (e.dur ?? 0)
  }
  return tasks
}

/** Clips tasks to [from, to) and shifts them so `from` is 0. */
export function clip(tasks: readonly TaskTiming[], from: number, to: number): TaskTiming[] {
  const out: TaskTiming[] = []
  for (const t of tasks) {
    const start = Math.max(t.startTime, from)
    const end = Math.min(t.startTime + t.duration, to)
    if (end > start) out.push({ startTime: start - from, duration: end - start })
  }
  return out
}

/**
 * Builds the timeline for the page that recorded the user timing marks.
 * It starts `leadMs` before the first mark and ends at the last mark, so the
 * caller brackets the actions it wants to show with `performance.mark()`
 * calls, ending with one after the last action has settled.
 */
export function buildTimeline(events: readonly TraceEvent[], leadMs = 50): Timeline {
  const marks = userMarks(events)
  if (marks.length < 2) throw new Error('Need at least two performance.mark() calls in the trace to bound the timeline')
  const { pid, tid } = marks[0]
  if (threadName(events, pid, tid) !== MAIN_THREAD) throw new Error(`Marks were not recorded on ${MAIN_THREAD}`)

  const from = marks[0].ts / 1000 - leadMs
  const to = marks[marks.length - 1].ts / 1000
  const tracks: TimelineTrack[] = [{ name: 'Main thread', tasks: clip(topLevelTasks(events, pid, tid), from, to) }]

  // Same renderer process; a page that started several workers gets one track each.
  const workerTids = [
    ...new Set(
      events
        .filter((e) => e.ph === 'M' && e.name === 'thread_name' && e.pid === pid && e.args?.name === WORKER_THREAD)
        .map((e) => e.tid),
    ),
  ]
  workerTids.forEach((wt, i) => {
    const tasks = clip(topLevelTasks(events, pid, wt), from, to)
    if (tasks.length) tracks.push({ name: workerTids.length > 1 ? `Worker ${i + 1}` : 'Worker', tasks })
  })

  return {
    durationMs: to - from,
    marks: marks.map((m) => ({ name: m.name, time: m.ts / 1000 - from })),
    tracks,
  }
}

/** Accepts both trace formats Chrome writes: a bare event array or `{ traceEvents: [...] }`. */
export function readTrace(json: string): TraceEvent[] {
  const data: unknown = JSON.parse(json)
  const events = Array.isArray(data) ? data : (data as { traceEvents?: unknown }).traceEvents
  if (!Array.isArray(events)) throw new Error('Not a Chrome trace: expected an array or { traceEvents }')
  return events as TraceEvent[]
}
