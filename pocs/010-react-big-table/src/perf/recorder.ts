import type { TaskTiming } from './blocking.ts'

export interface Recorder {
  /** Every long task seen since start (or the last reset). */
  tasks(): readonly TaskTiming[]
  reset(): void
  stop(): void
}

/** True where the browser reports long tasks (Chromium-based browsers). */
export const longTasksSupported = () =>
  typeof PerformanceObserver !== 'undefined' && (PerformanceObserver.supportedEntryTypes?.includes('longtask') ?? false)

/**
 * Records long tasks on the current thread. Returns null where the Long Tasks
 * API is missing (Firefox and Safari at the time of writing), so callers can
 * say "not supported" instead of showing a misleading zero.
 */
export function startRecorder(onChange?: (tasks: readonly TaskTiming[]) => void): Recorder | null {
  if (!longTasksSupported()) return null
  let tasks: TaskTiming[] = []
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) tasks.push({ startTime: e.startTime, duration: e.duration })
    onChange?.(tasks)
  })
  observer.observe({ type: 'longtask', buffered: true })
  return {
    tasks: () => tasks,
    reset: () => {
      tasks = []
      onChange?.(tasks)
    },
    stop: () => observer.disconnect(),
  }
}
