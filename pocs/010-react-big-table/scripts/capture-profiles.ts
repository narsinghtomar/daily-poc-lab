/**
 * Records a Chrome performance trace of parse, sort and filter in the app
 * and in the main-thread baseline, then writes the screenshots used in the
 * README:
 *
 *   docs/profiles/timeline-*.png   main-thread and worker lanes from the trace, same time scale
 *   docs/profiles/app-*.png        the app after the run, with its long-task panel
 *   perf/traces/*.json             the raw traces (gitignored); open them in DevTools > Performance
 *
 *   yarn build && yarn profiles
 *
 * Uses the production build through `vite preview`, like `yarn measure`.
 * Each action is bracketed with `performance.mark()`, which lands in the
 * trace, so the timeline knows where Parse, Sort and Filter start.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Browser } from 'playwright'
import { preview } from 'vite'
import { buildTimeline, readTrace, type Timeline } from '../src/perf/trace.ts'
import { renderTimelineSvg } from '../src/perf/timelineSvg.ts'

const ROOT = resolve(import.meta.dirname, '..')
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: 'docs/profiles' },
    port: { type: 'string', default: '4319' },
  },
})
const OUT = resolve(ROOT, values.out)
const TRACES = resolve(ROOT, 'perf/traces')

const SETTLE_MS = 500
const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'toplevel', '__metadata']

const MODES = [
  { slug: 'worker', title: 'After: parse, sort and filter in a Web Worker', query: '' },
  { slug: 'main-thread', title: 'Before: parse, sort and filter on the main thread', query: '?baseline' },
] as const

async function profile(browser: Browser, baseUrl: string, mode: (typeof MODES)[number]): Promise<Timeline> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })
  try {
    page.setDefaultTimeout(60_000)
    await page.goto(baseUrl + '/' + mode.query)
    const parseButton = page.locator('.actions button:not([disabled])', { hasText: /^Parse/ })
    await parseButton.waitFor()
    await page.waitForTimeout(SETTLE_MS)

    const mark = (name: string) => page.evaluate((n) => void performance.mark(n), name)
    await browser.startTracing(page, { categories: CATEGORIES })

    await mark('Parse')
    await parseButton.click()
    await page.locator('.vt-status').waitFor()
    await page.waitForTimeout(SETTLE_MS)

    await mark('Sort')
    await page.locator('.vt-sort', { hasText: 'Name' }).click()
    await page.locator('.vt-arrow', { hasText: '▲' }).waitFor()
    await page.getByText(/^All [\d,]+ rows/).waitFor()
    await page.waitForTimeout(SETTLE_MS)

    await mark('Filter')
    await page.getByRole('searchbox').fill('berlin')
    await page.getByText(/rows match/).waitFor()
    await page.waitForTimeout(SETTLE_MS)
    await mark('End')

    const trace = (await browser.stopTracing()).toString('utf8')
    writeFileSync(resolve(TRACES, `${mode.slug}.json`), trace)
    await page.screenshot({ path: resolve(OUT, `app-${mode.slug}.png`), fullPage: true })
    return buildTimeline(readTrace(trace))
  } finally {
    await page.close()
  }
}

async function screenshotSvg(browser: Browser, svg: string, path: string) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 200 }, deviceScaleFactor: 2 })
  try {
    await page.setContent(`<!doctype html><body style="margin:0">${svg}</body>`)
    await page.locator('svg').screenshot({ path })
  } finally {
    await page.close()
  }
}

async function main() {
  if (!existsSync(resolve(ROOT, 'dist/index.html')) || !existsSync(resolve(ROOT, 'dist/data/rows-100k.csv'))) {
    throw new Error('No production build with the fixture. Run: yarn fixture && yarn build')
  }
  mkdirSync(OUT, { recursive: true })
  mkdirSync(TRACES, { recursive: true })
  const server = await preview({ root: ROOT, preview: { port: Number(values.port), strictPort: true }, logLevel: 'warn' })
  const browser = await chromium.launch()
  try {
    const timelines: Timeline[] = []
    for (const mode of MODES) {
      process.stdout.write(`Profiling ${mode.slug}\n`)
      timelines.push(await profile(browser, `http://localhost:${values.port}`, mode))
    }
    // One time scale for both images, so their widths compare directly.
    const axisMs = Math.max(...timelines.map((t) => t.durationMs))
    for (const [i, mode] of MODES.entries()) {
      const svg = renderTimelineSvg(timelines[i], { title: mode.title, axisMs })
      await screenshotSvg(browser, svg, resolve(OUT, `timeline-${mode.slug}.png`))
    }
    process.stdout.write(`Wrote ${OUT} and ${TRACES}\n`)
  } finally {
    await browser.close()
    await new Promise<void>((done) => server.httpServer.close(() => done()))
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
