/**
 * Renders a `Timeline` as a standalone SVG in the style of a profiler's
 * thread view: one lane per thread, a bar per task, long tasks highlighted
 * and their blocking part (beyond 50 ms) drawn in red. Returns a string so it
 * can be written to a file or screenshotted; no DOM needed.
 */
import { LONG_TASK_MS, formatSummary, summarize } from './blocking.ts'
import type { Timeline } from './trace.ts'

export interface SvgOptions {
  title: string
  /** Total image width in px. */
  width?: number
  /**
   * Length of the time axis in ms. Pass the same value to several timelines
   * to draw them on one scale; defaults to the timeline's own length.
   */
  axisMs?: number
}

const LABEL_W = 120
const PAD = 16
const HEADER_H = 64
const MARK_H = 22
const LANE_H = 34
const LANE_GAP = 10
const AXIS_H = 28
const LEGEND_H = 28
/** Tasks narrower than this still get a sliver, so a burst of short tasks is visible. */
const MIN_BAR_PX = 0.75

const COLORS = {
  bg: '#ffffff',
  text: '#1f2328',
  muted: '#656d76',
  lane: '#f3f4f6',
  grid: '#e5e7eb',
  task: '#7c9cbf',
  long: '#f0a04b',
  blocking: '#d1242f',
  mark: '#6e40c9',
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const r1 = (n: number) => Math.round(n * 10) / 10

/** A tick step that gives roughly 6 to 12 ticks: 1, 2 or 5 times a power of ten. */
export function tickStep(axisMs: number): number {
  const raw = axisMs / 8
  const pow = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (raw <= m * pow) return m * pow
  return 10 * pow
}

export function renderTimelineSvg(timeline: Timeline, opts: SvgOptions): string {
  const width = opts.width ?? 1200
  const axisMs = Math.max(opts.axisMs ?? timeline.durationMs, 1)
  const plotW = width - LABEL_W - PAD * 2
  const x = (ms: number) => LABEL_W + PAD + (ms / axisMs) * plotW
  const lanesTop = HEADER_H + MARK_H
  const lanesH = timeline.tracks.length * (LANE_H + LANE_GAP) - LANE_GAP
  const axisTop = lanesTop + lanesH + 6
  const height = axisTop + AXIS_H + LEGEND_H + PAD

  const main = timeline.tracks[0]
  const subtitle = main ? `Main thread: ${formatSummary(summarize(main.tasks))}` : 'No main-thread tasks'
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12">`,
    `<rect width="100%" height="100%" fill="${COLORS.bg}"/>`,
    `<text x="${PAD}" y="${PAD + 14}" font-size="16" font-weight="600" fill="${COLORS.text}">${esc(opts.title)}</text>`,
    `<text x="${PAD}" y="${PAD + 36}" fill="${COLORS.muted}">${esc(subtitle)}</text>`,
  ]

  // Grid and axis.
  const step = tickStep(axisMs)
  for (let t = 0; t <= axisMs + 1e-6; t += step) {
    const gx = r1(x(t))
    out.push(
      `<line x1="${gx}" y1="${lanesTop}" x2="${gx}" y2="${axisTop}" stroke="${COLORS.grid}"/>`,
      `<text x="${gx}" y="${axisTop + 16}" text-anchor="middle" fill="${COLORS.muted}">${Math.round(t).toLocaleString('en-US')} ms</text>`,
    )
  }

  // Lanes.
  timeline.tracks.forEach((track, i) => {
    const top = lanesTop + i * (LANE_H + LANE_GAP)
    out.push(
      `<text x="${PAD}" y="${top + LANE_H / 2 + 4}" font-weight="600" fill="${COLORS.text}">${esc(track.name)}</text>`,
      `<rect x="${LABEL_W + PAD}" y="${top}" width="${plotW}" height="${LANE_H}" fill="${COLORS.lane}"/>`,
    )
    for (const t of track.tasks) {
      if (t.startTime >= axisMs) continue
      const end = Math.min(t.startTime + t.duration, axisMs)
      const bx = x(t.startTime)
      const bw = Math.max(x(end) - bx, MIN_BAR_PX)
      const long = t.duration > LONG_TASK_MS
      out.push(
        `<rect x="${r1(bx)}" y="${top + 4}" width="${r1(bw)}" height="${LANE_H - 8}" fill="${long ? COLORS.long : COLORS.task}"><title>${Math.round(t.duration)} ms task</title></rect>`,
      )
      // The blocking part: everything after the first 50 ms of a long task.
      if (long && t.startTime + LONG_TASK_MS < axisMs) {
        const blx = x(t.startTime + LONG_TASK_MS)
        out.push(
          `<rect x="${r1(blx)}" y="${top + 4}" width="${r1(Math.max(x(end) - blx, MIN_BAR_PX))}" height="${LANE_H - 8}" fill="${COLORS.blocking}"/>`,
        )
      }
    }
  })

  // Action marks; the last mark only closes the timeline.
  for (const m of timeline.marks.slice(0, -1)) {
    if (m.time > axisMs) continue
    const mx = r1(x(m.time))
    out.push(
      `<line x1="${mx}" y1="${HEADER_H + 4}" x2="${mx}" y2="${axisTop}" stroke="${COLORS.mark}" stroke-dasharray="4 3"/>`,
      `<text x="${mx + 4}" y="${HEADER_H + 14}" font-weight="600" fill="${COLORS.mark}">${esc(m.name)}</text>`,
    )
  }

  // Legend.
  const ly = axisTop + AXIS_H + 8
  const items: [string, string][] = [
    [COLORS.task, 'Task'],
    [COLORS.long, `Long task (over ${LONG_TASK_MS} ms)`],
    [COLORS.blocking, 'Blocking time (beyond 50 ms)'],
  ]
  let lx = LABEL_W + PAD
  for (const [color, label] of items) {
    out.push(
      `<rect x="${lx}" y="${ly}" width="12" height="12" fill="${color}"/>`,
      `<text x="${lx + 18}" y="${ly + 10}" fill="${COLORS.text}">${esc(label)}</text>`,
    )
    lx += 40 + label.length * 6.5
  }

  out.push('</svg>')
  return out.join('\n')
}
