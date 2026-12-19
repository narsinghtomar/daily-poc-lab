import { describe, expect, it } from 'vitest'
import { buildTimeline, clip, readTrace, topLevelTasks, type TraceEvent } from './trace.ts'
import { renderTimelineSvg, tickStep } from './timelineSvg.ts'

const PID = 10
const MAIN = 11
const WORKER = 12
const meta = (tid: number, name: string, pid = PID): TraceEvent => ({ name: 'thread_name', ph: 'M', pid, tid, ts: 0, args: { name } })
/** A RunTask event; times in ms for readability, stored in µs like Chrome does. */
const task = (tid: number, startMs: number, durMs: number, pid = PID): TraceEvent => ({
  name: 'RunTask',
  ph: 'X',
  pid,
  tid,
  ts: startMs * 1000,
  dur: durMs * 1000,
})
const mark = (name: string, ms: number): TraceEvent => ({ name, ph: 'I', cat: 'blink.user_timing', pid: PID, tid: MAIN, ts: ms * 1000 })

const trace: TraceEvent[] = [
  meta(MAIN, 'CrRendererMain'),
  meta(WORKER, 'DedicatedWorker thread'),
  meta(1, 'CrRendererMain', 99), // another renderer, ignored
  task(MAIN, 900, 20), // before the timeline
  mark('Parse', 1000),
  task(MAIN, 1010, 5),
  task(WORKER, 1020, 300),
  task(MAIN, 1400, 120),
  task(MAIN, 1410, 30), // nested inside the 120 ms task
  task(1, 1400, 500, 99), // other process
  mark('Sort', 1600),
  task(MAIN, 1990, 40), // runs past the end mark
  mark('End', 2000),
]

describe('topLevelTasks', () => {
  it('keeps one thread, drops nested tasks and converts µs to ms', () => {
    expect(topLevelTasks(trace, PID, MAIN)).toEqual([
      { startTime: 900, duration: 20 },
      { startTime: 1010, duration: 5 },
      { startTime: 1400, duration: 120 },
      { startTime: 1990, duration: 40 },
    ])
  })

  it('keeps the outer task when two start together', () => {
    expect(topLevelTasks([task(MAIN, 0, 10), task(MAIN, 0, 80)], PID, MAIN)).toEqual([{ startTime: 0, duration: 80 }])
  })
})

describe('clip', () => {
  it('drops tasks outside, trims tasks crossing the edges and shifts to 0', () => {
    const tasks = [
      { startTime: 0, duration: 10 },
      { startTime: 95, duration: 10 },
      { startTime: 150, duration: 10 },
      { startTime: 195, duration: 10 },
      { startTime: 300, duration: 10 },
    ]
    expect(clip(tasks, 100, 200)).toEqual([
      { startTime: 0, duration: 5 },
      { startTime: 50, duration: 10 },
      { startTime: 95, duration: 5 },
    ])
  })
})

describe('buildTimeline', () => {
  it('bounds the timeline by the marks and builds main and worker tracks for the marked page', () => {
    const t = buildTimeline(trace, 50)
    expect(t.durationMs).toBe(1050)
    expect(t.marks).toEqual([
      { name: 'Parse', time: 50 },
      { name: 'Sort', time: 650 },
      { name: 'End', time: 1050 },
    ])
    expect(t.tracks.map((tr) => tr.name)).toEqual(['Main thread', 'Worker'])
    expect(t.tracks[0].tasks).toEqual([
      { startTime: 60, duration: 5 },
      { startTime: 450, duration: 120 },
      { startTime: 1040, duration: 10 },
    ])
    expect(t.tracks[1].tasks).toEqual([{ startTime: 70, duration: 300 }])
  })

  it('leaves out a worker that did nothing in the window', () => {
    const t = buildTimeline(trace.filter((e) => !(e.tid === WORKER && e.ph === 'X')))
    expect(t.tracks.map((tr) => tr.name)).toEqual(['Main thread'])
  })

  it('needs two marks on the renderer main thread', () => {
    expect(() => buildTimeline([meta(MAIN, 'CrRendererMain'), mark('Only', 0)])).toThrow(/two performance.mark/)
    expect(() => buildTimeline([meta(MAIN, 'Compositor'), mark('A', 0), mark('B', 1)])).toThrow(/CrRendererMain/)
  })
})

describe('readTrace', () => {
  it('reads both Chrome trace formats', () => {
    expect(readTrace('[{"name":"x"}]')).toEqual([{ name: 'x' }])
    expect(readTrace('{"traceEvents":[{"name":"y"}],"metadata":{}}')).toEqual([{ name: 'y' }])
    expect(() => readTrace('{"foo":1}')).toThrow(/Not a Chrome trace/)
  })
})

describe('renderTimelineSvg', () => {
  const timeline = buildTimeline(trace, 50)

  it('draws a lane per thread, a bar per task and the blocking part of long tasks', () => {
    const svg = renderTimelineSvg(timeline, { title: 'Worker <app>' })
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('Worker &lt;app&gt;')
    expect(svg).toContain('>Main thread<')
    expect(svg).toContain('>Worker<')
    expect(svg.match(/ ms task<\/title>/g)).toHaveLength(4) // 3 main + 1 worker
    expect(svg.match(/fill="#d1242f"\/>/g)).toHaveLength(3) // long main and worker tasks + the legend swatch
    expect(svg).toContain('Main thread: 1 long task, longest 120 ms, 70 ms blocking')
  })

  it('labels every mark but the closing one', () => {
    const svg = renderTimelineSvg(timeline, { title: 't' })
    expect(svg).toContain('>Parse<')
    expect(svg).toContain('>Sort<')
    expect(svg).not.toContain('>End<')
  })

  it('cuts tasks off at a shorter shared axis', () => {
    const svg = renderTimelineSvg(timeline, { title: 't', axisMs: 400 })
    expect(svg.match(/ ms task<\/title>/g)).toHaveLength(2) // the 5 ms main task and the worker task
    expect(svg).not.toContain('>Sort<')
  })
})

describe('tickStep', () => {
  it('picks 1, 2 or 5 times a power of ten', () => {
    expect(tickStep(1000)).toBe(200)
    expect(tickStep(3000)).toBe(500)
    expect(tickStep(80)).toBe(10)
  })
})
