/**
 * Measures main-thread blocking for each mode of the app in headless Chromium
 * and writes a Markdown report.
 *
 *   yarn build && yarn measure            3 runs per mode, median reported
 *   node scripts/measure-blocking.ts --runs 5 --out perf/results.md
 *
 * Serves the production build with `vite preview`, so numbers are not skewed
 * by dev-mode React or on-demand module transforms. A `PerformanceObserver`
 * for `longtask` is installed before any app code runs; for each action the
 * script notes `performance.now()` in the page, performs the action, waits
 * for the UI to show the result plus a short settle period, then summarizes
 * the long tasks that overlap that window.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Page } from 'playwright'
import { preview } from 'vite'
import { summarize, within, type BlockingSummary, type TaskTiming } from '../src/perf/blocking.ts'

const ROOT = resolve(import.meta.dirname, '..')

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: '3' },
    out: { type: 'string', default: 'perf/results.md' },
    port: { type: 'string', default: '4317' },
  },
})
const RUNS = Number(values.runs)
const OUT = resolve(ROOT, values.out)

/** Long tasks that start this long after the UI shows the result still count; React commits and layout land here. */
const SETTLE_MS = 500
/** The fully naive mode mounts 100k rows; give it room before calling it a failure. */
const ACTION_TIMEOUT = 180_000

const MODES = [
  { name: 'Worker + virtualized (the app)', query: '' },
  { name: 'Main thread + virtualized', query: '?baseline' },
  { name: 'Worker + all rows in the DOM', query: '?render=plain' },
  { name: 'Main thread + all rows in the DOM', query: '?baseline&render=plain' },
] as const

type ActionName = 'Parse 100k rows' | 'Sort by name' | 'Filter "berlin"'

interface Measurement {
  /** Action start to the result being on screen. */
  wallMs: number
  blocking: BlockingSummary
}

/** Runs in the page before any app script; kept as a string because this file is type-checked without the DOM lib. */
const OBSERVER_SCRIPT = `
  window.__longTasks = []
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__longTasks.push({ startTime: e.startTime, duration: e.duration })
  }).observe({ type: 'longtask', buffered: true })
`

async function collect(page: Page, from: number): Promise<TaskTiming[]> {
  await page.waitForTimeout(SETTLE_MS)
  const tasks = (await page.evaluate('window.__longTasks')) as TaskTiming[]
  return within(tasks, from)
}

async function measure(page: Page, act: () => Promise<void>, done: () => Promise<void>): Promise<Measurement> {
  const from = await page.evaluate(() => performance.now())
  await act()
  await done()
  const wallMs = (await page.evaluate(() => performance.now())) - from
  return { wallMs, blocking: summarize(await collect(page, from)) }
}

async function runMode(query: string, baseUrl: string): Promise<Record<ActionName, Measurement>> {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.addInitScript({ content: OBSERVER_SCRIPT })
    page.setDefaultTimeout(ACTION_TIMEOUT)
    await page.goto(baseUrl + '/' + query)
    // Enabled once the HEAD check has found the fixture.
    const parseButton = page.locator('.actions button:not([disabled])', { hasText: /^Parse/ })
    await parseButton.waitFor()
    await page.waitForTimeout(SETTLE_MS) // let page-load tasks finish before the first window opens

    const status = page.locator('.vt-status')
    const viewStatus = page.getByText(/rows match|^All [\d,]+ rows/)

    const parse = await measure(
      page,
      () => parseButton.click(),
      () => status.waitFor(),
    )
    const sort = await measure(
      page,
      () => page.locator('.vt-sort', { hasText: 'Name' }).click(),
      async () => {
        await page.locator('.vt-arrow', { hasText: '▲' }).waitFor()
        await viewStatus.waitFor()
      },
    )
    const filter = await measure(
      page,
      () => page.getByRole('searchbox').fill('berlin'),
      () => page.getByText(/rows match/).waitFor(),
    )
    return { 'Parse 100k rows': parse, 'Sort by name': sort, 'Filter "berlin"': filter }
  } finally {
    await browser.close()
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

function medianOf(ms: Measurement[]): Measurement {
  const pick = (f: (m: Measurement) => number) => median(ms.map(f))
  return {
    wallMs: pick((m) => m.wallMs),
    blocking: {
      count: pick((m) => m.blocking.count),
      longestMs: pick((m) => m.blocking.longestMs),
      blockingMs: pick((m) => m.blocking.blockingMs),
      totalMs: pick((m) => m.blocking.totalMs),
    },
  }
}

const ms = (n: number) => `${Math.round(n).toLocaleString('en-US')} ms`

async function main() {
  if (!existsSync(resolve(ROOT, 'dist/index.html')) || !existsSync(resolve(ROOT, 'dist/data/rows-100k.csv'))) {
    throw new Error('No production build with the fixture. Run: yarn fixture && yarn build')
  }
  const server = await preview({ root: ROOT, preview: { port: Number(values.port), strictPort: true }, logLevel: 'warn' })
  const baseUrl = `http://localhost:${values.port}`
  const lines: string[] = []
  try {
    const version = await chromium.launch().then(async (b) => {
      const v = b.version()
      await b.close()
      return v
    })
    lines.push(
      `Chromium ${version} (headless), ${cpus().length} CPUs (${cpus()[0]?.model.trim() ?? 'unknown'}), production build, median of ${RUNS} runs (each column on its own).`,
      `Long task: over 50 ms on the main thread. Blocking: the part of each long task beyond 50 ms (Total Blocking Time).`,
      '',
      '| Mode | Action | Wall time | Long tasks | Longest task | Blocking time |',
      '|---|---|---:|---:|---:|---:|',
    )
    for (const mode of MODES) {
      const runs: Record<string, Measurement>[] = []
      for (let i = 0; i < RUNS; i++) {
        process.stdout.write(`${mode.name}: run ${i + 1}/${RUNS}\n`)
        runs.push(await runMode(mode.query, baseUrl))
      }
      for (const action of Object.keys(runs[0]) as ActionName[]) {
        const m = medianOf(runs.map((r) => r[action]))
        lines.push(
          `| ${mode.name} | ${action} | ${ms(m.wallMs)} | ${m.blocking.count} | ${ms(m.blocking.longestMs)} | ${ms(m.blocking.blockingMs)} |`,
        )
      }
    }
  } finally {
    await new Promise<void>((done) => server.httpServer.close(() => done()))
  }
  const report = lines.join('\n') + '\n'
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, `# Main-thread blocking\n\nGenerated by \`yarn measure\`.\n\n${report}`)
  process.stdout.write(`\n${report}\nWrote ${OUT}\n`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
