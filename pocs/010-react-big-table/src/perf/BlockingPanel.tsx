import { useEffect, useRef, useState } from 'react'
import { EMPTY_SUMMARY, summarize, type BlockingSummary } from './blocking.ts'
import { longTasksSupported, startRecorder, type Recorder } from './recorder.ts'

interface Props {
  /** Changing this clears the counters, so each action is measured on its own. */
  resetKey: unknown
}

/**
 * Live main-thread long-task counters. The observer callback itself runs on
 * the main thread, so the summary is computed there but only re-rendered when
 * a long task arrives: there is nothing to do while the thread is idle.
 */
export function BlockingPanel({ resetKey }: Props) {
  const recorderRef = useRef<Recorder | null>(null)
  const [supported] = useState(longTasksSupported)
  const [summary, setSummary] = useState<BlockingSummary>(EMPTY_SUMMARY)

  useEffect(() => {
    const recorder = startRecorder((tasks) => setSummary(summarize(tasks)))
    recorderRef.current = recorder
    return () => recorder?.stop()
  }, [])

  useEffect(() => {
    recorderRef.current?.reset()
  }, [resetKey])

  if (!supported) {
    return <p className="muted">This browser has no Long Tasks API; open the app in Chrome or Edge to see blocking time.</p>
  }
  return (
    <dl>
      <div>
        <dt>Long tasks</dt>
        <dd>{summary.count}</dd>
      </div>
      <div>
        <dt>Longest</dt>
        <dd>{Math.round(summary.longestMs)} ms</dd>
      </div>
      <div>
        <dt>Blocking time</dt>
        <dd>{Math.round(summary.blockingMs)} ms</dd>
      </div>
    </dl>
  )
}
