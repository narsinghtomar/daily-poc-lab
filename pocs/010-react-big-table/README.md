# 010 · 100k-row table: virtualization + Web Worker CSV parsing

**Stack:** React / Next.js · **Week:** 8 · **Status:** in progress

## Problem
Admin and reporting screens regularly get handed a CSV export with tens of thousands of rows. Parsing it on the main thread and rendering every row freezes the tab for seconds. This POC loads a 100k-row CSV while keeping the UI responsive.

## What this POC shows
- Vite + React 19 + TypeScript app, with a strict `tsc -b` build and oxlint
- A deterministic fixture generator: 100,000 rows, 11 columns, about 10 MB, byte-identical for a given seed, so benchmark numbers are comparable between runs and machines
- The fixture deliberately includes RFC 4180 edge cases (quoted commas, doubled quotes, embedded newlines, non-ASCII names), so the parser has to be correct, not just fast: the file has 100,001 records but 110,137 physical lines
- The generator streams in 1,000-line chunks with backpressure and writes to a temp file then renames, so it uses flat memory and never leaves a truncated fixture behind
- One schema module (`src/data/schema.ts`) is shared by the Node generator and the browser app
- The app checks the fixture is served with a `HEAD` request and tells you to generate it if it is missing
- **CSV parsing in a Web Worker:** the worker fetches the file as a stream, decodes it chunk by chunk and parses it with an incremental RFC 4180 parser, so the main thread never touches the 10 MB string. 100,000 rows parse in about 450 ms (worker time, dev build, headless Chromium)
- **Progress events:** bytes read (from the raw stream, so they match `Content-Length`) and rows parsed, throttled to one message per 50 ms; the UI shows a progress bar, or an indeterminate one if the size is unknown or the body is compressed
- Cancel or restart terminates the worker, which also aborts its fetch, so a stale job can never overwrite newer state
- Bad input fails loudly with the record number: wrong header, wrong field count, non-numeric values, an unclosed quote, or a runaway record over 1M characters
- **Virtualized table (TanStack Virtual):** all 100,000 parsed rows are scrollable, but only the visible rows plus 10 of overscan are in the DOM (about 26 to 38 rows). Fixed 32 px rows, so the scroll height is computed, not measured: 100,000 × 32 + 36 px header = 3,200,036 px, checked in the browser
- **Sticky header without JS scroll syncing:** header and rows share one scroll element on both axes; the header is `position: sticky; top: 0` and the virtualizer gets `scrollMargin` equal to the header height, so rows start below it
- One CSS grid template, built from the column config, is used by the header and every row, so columns cannot drift out of alignment
- Column config (`src/table/columns.ts`) owns labels, widths, alignment and formatting: grouped salaries, one-decimal scores, Yes/No, and multi-line notes collapsed to one line with the full text in a tooltip
- ARIA grid roles with `aria-rowcount` / `aria-rowindex`, so assistive tech knows the real size of a table it only sees a slice of; the scroll element is focusable for keyboard scrolling, and the table sits outside the live region so scrolling is not announced
- A status line shows which rows are on screen (excluding rows hidden under the sticky header) and how many rows are in the DOM
- **Sort and filter off the main thread:** after parsing, the same worker keeps the rows and answers queries with a `Uint32Array` of row indices, transferred (not copied). The rows cross the thread boundary once; every sort or filter after that moves about 4 bytes per matching row
- Click a header to sort ascending, descending, then back to file order (`aria-sort` on the header). Sorts are stable in both directions: equal values keep file order. Text uses `Intl.Collator` (case- and accent-insensitive, numeric-aware); numbers, dates and booleans compare directly
- Filter is a case-insensitive substring over what the table shows (so `120,000` matches a salary, and a note's newline is a space), on all columns or one; it never matches across two columns
- Each sorted order and each column's search text is built once and cached in the worker. On 100k rows (Node, warm JIT): first sort by name about 190 ms, then under 1 ms; first all-column filter about 240 ms, then about 17 ms
- Stale results cannot win: the filter box is debounced (150 ms), the worker drops queries superseded while it was busy, and the hook ignores any result whose id is not the latest. The current order stays on screen until the new one arrives, and a new order scrolls back to the top
- Checked in headless Chromium: sort, re-sort, filter, column filter, no-match and reset, with a `longtask` observer on the main thread reporting no long tasks throughout
- **Main-thread blocking, measured:** a live panel in the app counts long tasks (over 50 ms), the longest one and blocking time (the part of each task beyond 50 ms, as Total Blocking Time defines it), reset on every parse and query
- **Baseline modes for before/after**, picked from the URL so the same build can be measured both ways: `?baseline` parses, sorts and filters on the main thread (same parser and query engine, so only *where* the work runs changes), and `?render=plain` mounts every row instead of virtualizing
- `yarn measure` drives all four combinations in headless Chromium against the production build, with a `longtask` observer installed before any app code, and writes the median of 3 runs to [`perf/results.md`](perf/results.md)
- **Profiler screenshots from real traces:** `yarn profiles` records a Chrome performance trace (the same format the DevTools Performance panel saves) of parse, sort and filter in the app and in the main-thread baseline, then draws the main-thread and worker lanes from it on one time scale. Actions are bracketed with `performance.mark()`, which shows up in the trace, so the timeline knows where each one starts

## Results
Headless Chromium 158, 4 vCPUs, production build, median of 3 runs. Full table and method: [`perf/results.md`](perf/results.md).

| Action | Before (main thread, all rows in the DOM) | Main thread, virtualized | After (worker, virtualized) |
|---|---:|---:|---:|
| Parse 100k rows | 2,278 ms blocking, longest task 2,059 ms | 110 ms, longest 160 ms | **20 ms**, longest 70 ms |
| Sort by name | 92,152 ms blocking, longest 92,202 ms | 166 ms, longest 216 ms | **0 ms**, no long tasks |
| Filter "berlin" | 2,140 ms blocking, longest 1,288 ms | 136 ms, longest 186 ms | **0 ms**, no long tasks |

What the numbers say:
- **Virtualization is the big win.** Mounting 1.1M cells costs seconds on every change, and re-sorting 100k keyed rows freezes the tab for over a minute and a half (React reorders every DOM row). Virtualizing cuts blocking time by 15x to over 500x before any worker is involved
- **The worker removes the rest.** Sort and filter go from one 150-220 ms freeze to zero long tasks. Parsing goes from 110 ms to 20 ms of blocking: the one remaining long task (about 70 ms) is on the main thread when the rows arrive, most likely the structured-clone deserialization of 100k objects plus the first table render
- **Off the main thread is not faster, it is non-blocking.** The worker's first filter takes longer end to end (800 ms vs 453 ms: 150 ms debounce, building the search text, two message hops), but the page keeps scrolling and typing the whole time
- The worker alone does not save a non-virtualized table: with every row in the DOM, blocking is about the same whichever thread parses, because rendering dominates
- Wall time in the all-rows modes is far above blocking time (15 s vs 2 s for parsing); the gap is browser work outside the reported long tasks (style, layout and paint of a 3.2M px page, GC) and was not broken down further here

## Profiles
Recorded with `yarn profiles` (production build, headless Chromium, 4 vCPUs, one run each, so the numbers are a little different from the medians above). Both timelines use the same time scale. Each bar is one top-level scheduler task (`RunTask` in the trace); orange is a long task and red is its blocking part, the time beyond the first 50 ms.

![Worker timeline: the main thread stays in short tasks while the worker runs the long ones](docs/profiles/timeline-worker.png)

![Main-thread timeline: parse, sort and filter each end in one long blocking task](docs/profiles/timeline-main-thread.png)

How to read them:
- **Before:** each action ends in one long task on the main thread (214 ms for parse, 275 ms for sort, 233 ms for filter in this run). Nothing else can run during those: no scrolling, typing or painting
- **After:** the same long tasks are still there, but in the worker lane. The worker's sort (245 ms) and filter (258 ms) tasks would have frozen the page; on the main thread there are only short tasks: progress messages, React commits and the filter box's keystrokes
- The one long task left on the main thread in the worker run (about 100 ms) comes right after the worker's parse finishes: it is the main thread receiving 100,000 row objects and rendering the first table, the same task `yarn measure` reports
- The worker's sort and filter look *longer* than the main thread's (first sort builds the collator order, first filter builds the search text, plus the 150 ms debounce before the filter starts). That is the trade: the work is not faster, it is somewhere the user does not feel it

What the app shows after each run (the blocking panel counts only the last action, the filter):

| After (worker) | Before (main thread) |
|---|---|
| ![App after a worker run: 0 long tasks during the filter](docs/profiles/app-worker.png) | ![App after a main-thread run: one long task during the filter](docs/profiles/app-main-thread.png) |

The raw traces are written to `perf/traces/` (gitignored). Load one into Chrome DevTools > Performance (*Load profile*) to see the full flame chart, including which functions fill each long task.

## Run
```bash
yarn install
yarn fixture       # writes public/data/rows-100k.csv (gitignored, about 0.3 s)
yarn dev           # http://localhost:5173, also generates the fixture first if missing
yarn test          # generator, CSV parser, loader, table layout, query engine and blocking-summary tests (Vitest)
yarn build && yarn measure   # before/after blocking numbers into perf/results.md (about 13 min, mostly the no-virtualization modes)
yarn build && yarn profiles  # traces into perf/traces/, timeline and app screenshots into docs/profiles/ (about 20 s)
yarn typecheck && yarn lint
yarn build         # note: the fixture is copied into dist/data/
```

Generator options: `node scripts/generate-fixture.ts --rows 1000000 --seed 7 --out /tmp/big.csv`. Scripts run as TypeScript directly through Node's built-in type stripping (Node 22.18+), so there is no ts-node or build step.

`yarn measure` and `yarn profiles` need a Chromium for Playwright: run `yarn playwright install chromium` once if you do not have one. Open `/?baseline`, `/?render=plain` or `/?baseline&render=plain` in `yarn dev` or `yarn preview` to try the baselines by hand.

Project created with `yarn create vite . --template react-ts`, then trimmed.

## Layout
| Path | What |
|------|------|
| `src/data/schema.ts` | Columns, `Row` type, fixture URL and size; no DOM or Node APIs |
| `scripts/fixture.ts` | Seeded PRNG (mulberry32), row factory, RFC 4180 field quoting, chunked CSV generator |
| `scripts/generate-fixture.ts` | CLI that streams the CSV to disk |
| `scripts/fixture.test.ts` | Determinism, value ranges, chunk-size independence, round-trip through an RFC 4180 reader |
| `src/csv/parser.ts` | Incremental RFC 4180 parser: chunk-boundary safe (quotes, `""` escapes, CRLF), skips blank lines, record-numbered errors |
| `src/csv/rows.ts` | Header check and record to typed `Row` conversion |
| `src/csv/load.ts` | `ReadableStream<Uint8Array>` to `Row[]` with throttled progress; no worker APIs, so it is tested in Node |
| `src/csv/parse.worker.ts` | Worker entry: fetch, validate content type, run `loadRows`, post progress and rows; then keep the rows and answer queries with transferred index arrays, newest query only |
| `src/csv/protocol.ts` | Typed messages between the worker and the main thread |
| `src/csv/useCsvWorker.ts` | React hook: one worker per job, `idle / parsing / done / error` state, cancel; `update(patch)` sends sort/filter queries with ids and keeps only the latest answer |
| `src/query/engine.ts` | `QueryEngine`: stable cached sort orders per column and direction, cached lowercase search text, filter over a sorted order; `nextSort` header cycle. No worker APIs, so tested in Node |
| `src/query/FilterBar.tsx` | Debounced filter box and column picker |
| `src/query/engine.test.ts` | Numeric, text, boolean sorts, stability, filter on display text, column scope, no cross-column matches, cache safety, and a 5,000-row comparison against a naive sort and filter |
| `src/table/columns.ts` | Column labels, widths, alignment, formatters; grid template, row and header heights, visible-row range |
| `src/table/VirtualTable.tsx` | `useVirtualizer` table over an optional index list: sticky sortable header, absolutely positioned rows, ARIA grid roles, status line |
| `src/table/columns.test.ts` | Formatting, column order, grid template, visible range at top, middle, end and edge cases |
| `src/csv/*.test.ts` | Every chunk size down to 1 char, CR/LF split across chunks, round trip of the generator through a byte stream, progress throttling, error messages |
| `src/perf/blocking.ts` | Pure long-task maths: summary (count, longest, blocking time), time-window filter, formatting; shared by the app and the benchmark |
| `src/perf/recorder.ts` | `PerformanceObserver('longtask')` recorder with reset; null where the Long Tasks API is missing |
| `src/perf/BlockingPanel.tsx` | Live long-task counters, reset on each parse and query |
| `src/perf/mode.ts` | Reads `?baseline` and `?render=plain` from the URL |
| `src/baseline/parseText.ts` | Naive whole-string synchronous parse, with the same parser and row conversion as the worker |
| `src/baseline/useMainThreadCsv.ts` | Same interface as `useCsvWorker`, but parse, sort and filter run on the main thread |
| `src/baseline/PlainTable.tsx` | Same grid and formatters as `VirtualTable`, one DOM row per data row |
| `src/perf/*.test.ts`, `src/baseline/*.test.ts` | Blocking maths, URL modes, and the sync parse matching the streamed parse row for row |
| `scripts/measure-blocking.ts` | Playwright benchmark: `vite preview`, four modes, parse/sort/filter, median of N runs, Markdown report |
| `perf/results.md` | The recorded numbers |
| `src/perf/trace.ts` | Chrome trace to timeline: finds the marked page's main thread and its worker, top-level `RunTask`s without nested ones, clipped to the marks |
| `src/perf/timelineSvg.ts` | Timeline to a standalone SVG: a lane per thread, long tasks and their blocking part highlighted, action marks, shared time scale |
| `src/perf/trace.test.ts` | Thread selection, nesting, clipping, marks, both trace formats, and what the SVG draws |
| `scripts/capture-profiles.ts` | Playwright: traces parse, sort and filter in the app and the baseline, writes the traces and the PNG screenshots |
| `docs/profiles/` | The screenshots used in this README |
| `src/App.tsx` | App shell: fixture check, parse button, progress bar, filter bar, query status, virtualized table, blocking panel |

## What I'd do in production
- Never ship a 10 MB CSV as a static asset: stream it from object storage with compression (`Content-Encoding: br` brings this file down a lot) or move to a paginated API
- Keep generated fixtures out of git; generate them in CI from a pinned seed and record the hash
- Validate uploads against the schema (column count, types) and report the first bad line rather than failing silently
- For millions of rows, post columnar typed arrays (`Float64Array` per numeric column) as transferables instead of an array of objects: structured clone of 100k objects is cheap, of 5M it is not
- Warm the all-column search text in the worker right after parsing, or build it during the parse, so the first filter is not the slow one
- For server-sized data, push sort and filter to the API or a database (or DuckDB-Wasm/SQLite in the worker) instead of hand-written loops; the index-list protocol stays the same
- Persist the query in the URL so a sorted, filtered view can be shared and survives reload
- Browsers cap element height (around 16-33M px depending on the engine), so at 32 px a row a single scroll element tops out near 500k-1M rows; beyond that, scale the scroll position or page the data
- Resizable columns and variable row heights: keep widths in state feeding the same grid template, and switch to `measureElement` only if rows really need to grow

## Interview talking points
- Why a seeded generator instead of `Math.random()`: reproducible fixtures make performance regressions visible, and failing tests can be replayed exactly
- Why the fixture has nasty rows: splitting on `\n` and `,` would "work" on clean data and silently corrupt about 40% of records here (4 of the 10 note values need quoting)
- Streaming writes with backpressure (`write()` returns false, wait for `drain`) keep memory flat however many rows you ask for
- A streaming CSV parser must keep state across chunks: a chunk can end inside a quoted field, between the two quotes of a `""` escape, or between CR and LF. The tests feed the input 1 character at a time to prove it
- `TextDecoder.decode(chunk, { stream: true })` matters for the same reason: `ü` is two bytes and can be split across network chunks
- Virtualization turns DOM cost from O(rows) into O(viewport): 100,000 rows × 11 cells would be 1.1M nodes; the table renders about 300 cells at any time
- Fixed row height keeps it simple and exact: no measuring, `scrollHeight` is arithmetic, and jumping to row 50,000 is `index × 32`
- Sticky header inside the scroll element beats two synced scroll containers: no `onScroll` handler copying `scrollLeft`, so no one-frame lag between header and body
- Sort and filter return indices, not rows: a `Uint32Array` is transferable, so posting 100k results is a pointer handoff instead of a structured clone of 100k objects, and the main thread keeps its one copy of the rows
- Stable sort with a tie-break on the original index, in both directions: negating the comparator alone would reverse ties on descending sorts, and rows would jump around when you flip the direction
- Three layers against stale results: debounce in the UI, drop superseded work in the worker, and request ids on the way back. Debounce alone fails as soon as one query is slower than the next keystroke
- Measure from traces, not just counters: the long-task count says *that* the page froze, the trace says *which thread* and *when*, which is how the remaining 100 ms main-thread task was pinned to receiving the parsed rows
- Progress is throttled in the worker, not the UI: one `postMessage` per 64 KB chunk is about 160 React renders for a 10 MB file, most of which the screen cannot show

## Daily plan
- [x] Mon: Vite react-ts setup, generate 100k-row CSV fixture
- [x] Tue: Parse CSV in a Web Worker, progress events to UI
- [x] Wed: Virtualized table (TanStack Virtual) with sticky header
- [x] Thu: Sort + filter off main thread
- [x] Fri: Measure main-thread blocking before/after, record numbers
- [x] Sat: README with profiler screenshots
- [ ] Sun: weekly review in DEVLOG.md
