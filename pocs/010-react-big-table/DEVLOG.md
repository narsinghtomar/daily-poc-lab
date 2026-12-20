# Devlog · 010

## Mon
- Set up Vite + React 19 + TypeScript, a seeded 100k-row CSV fixture generator (about 10 MB, 0.3 s, streamed with backpressure) and 12 Vitest tests, including a round trip through an RFC 4180 reader. Typecheck, lint and build are clean.
- Learned: Vite's SPA fallback answers a missing `/data/rows-100k.csv` with `200 text/html`, so checking `res.ok` alone reports a missing fixture as present; the app also checks the content type.
- 2026-12-14 (W8 Mon): Add Vite React TypeScript setup and seeded 100k-row CSV fixture generator for big table POC

## Tue
- Added an incremental RFC 4180 parser and a Web Worker that streams the fixture, parses it and posts throttled progress (bytes and rows) to a progress bar. 100,000 rows in about 450 ms of worker time; 24 Vitest tests, typecheck, lint and build clean; checked end to end in headless Chromium.
- Learned: the worker's own `self` type comes from the WebWorker lib, which clashes with DOM in one tsconfig, so the worker declares the two members it uses instead.
- 2026-12-15 (W8 Tue): Parse the 100k-row CSV in a Web Worker with streamed progress events to the UI

## Wed
- Replaced the 5-row preview with a TanStack Virtual table over all 100,000 rows: sticky header in the same scroll element, one CSS grid template for header and rows, fixed 32 px rows, ARIA grid roles. 26 to 38 rows in the DOM at any scroll position; 33 Vitest tests, typecheck, lint and build clean; checked in headless Chromium at the top, middle and end of the list.
- Learned: with a sticky header inside the scroll element, the virtualizer's own range includes the rows hidden under the header (it has to render them), so the "rows on screen" status uses its own small calculation instead.
- 2026-12-16 (W8 Wed): Render all 100k parsed rows in a TanStack Virtual table with a sticky header

## Thu
- The parse worker now keeps the rows and sorts and filters them on request, answering with a transferred `Uint32Array` of row indices. Click-to-sort headers (stable, collator-based for text), a debounced filter on all columns or one, cached sort orders and search text, and latest-query-wins ids. 44 Vitest tests, typecheck, lint and build clean; checked in headless Chromium with a long-task observer that saw no main-thread long tasks.
- Learned: sorting a `Uint32Array` of indices with a comparator works fine and keeps the rows untouched, but a descending sort has to keep the index tie-break ascending, or equal salaries swap order every time you flip the direction.
- 2026-12-17 (W8 Thu): Sort and filter the 100k rows in the worker that owns them, returning transferred index arrays

## Fri
- Measured main-thread blocking before and after: a live long-task panel in the app, `?baseline` (parse, sort and filter on the main thread) and `?render=plain` (no virtualization) modes over the same build, and a Playwright benchmark (`yarn measure`) that records long tasks around parse, sort and filter in all four combinations. Results in `perf/results.md` and the README: parsing goes from 2,278 ms of blocking to 20 ms, sorting from 92 s to none, filtering from 2,140 ms to none. 57 Vitest tests, typecheck, lint and build clean.
- Learned: virtualization, not the worker, is most of the win; with every row in the DOM the worker barely changes blocking time, and a keyed re-sort of 100k mounted rows froze the page for over 90 s. The last 70 ms long task in the optimized app is the main thread receiving the 100k parsed rows.
- 2026-12-18 (W8 Fri): Measure main-thread blocking before and after with baseline modes and a Playwright long-task benchmark

## Sat
- Added profiler screenshots to the README: `yarn profiles` records a Chrome trace of parse, sort and filter in the app and the main-thread baseline, turns it into main-thread and worker lanes on one time scale, and screenshots the timelines and the app. 68 Vitest tests, typecheck, lint and build clean.
- Learned: the long tasks do not disappear with a worker, they move lanes; the trace makes that visible in a way the long-task counter cannot. `RunTask` events nest, so counting every one double-counts busy time; keep only top-level ones.
- 2026-12-19 (W8 Sat): Add profiler screenshots to the big table README from recorded Chrome traces

## Weekly review

### What worked
- Building the fixture first, seeded and full of RFC 4180 edge cases. Every later day had a fixed 10 MB input with known record and line counts, so parser bugs failed tests instead of showing up as odd rows, and benchmark numbers were comparable between runs.
- Keeping the hard parts free of worker and DOM APIs (`loadRows`, `QueryEngine`, the blocking and trace maths). They run in Node under Vitest, so 68 tests cover the logic, and the worker and hooks stay thin wiring.
- Feeding the parser one character at a time in tests. It is the cheapest way to prove that state survives every chunk boundary: inside a quote, between the two quotes of `""`, between CR and LF, inside a multi-byte character.
- Answering queries with a transferred `Uint32Array` of indices. The 100k rows cross the thread boundary once; after that a sort or filter moves about 4 bytes per row, and the main thread keeps one copy of the data.
- Baseline modes in the same build (`?baseline`, `?render=plain`). Only *where* the work runs changes, so the before/after comparison is honest, and it showed the surprise of the week: virtualization, not the worker, is most of the win.
- Checking claims with real traces rather than counters. The trace showed the long tasks move to the worker lane instead of disappearing, and pinned the last 70-100 ms main-thread task to receiving the parsed rows.

### What I would change
- Rows still arrive on the main thread as 100,000 objects in one structured clone, which is the one long task left. Since the worker already owns the rows, I would keep them there and send only the visible window (or columnar typed arrays) to the main thread, which also removes the second copy.
- The first all-column filter builds the search text on demand (about 240 ms in Node, 800 ms end to end in the browser). It should be built during the parse or warmed right after it, so no user action pays for it.
- `yarn measure` takes about 13 minutes, almost all in the non-virtualized modes that freeze for 90 s. I would cap those modes at a smaller row count or a timeout and record "over N s", so the benchmark is cheap enough to run in CI on every change.
- The benchmark and the profiles are separate scripts with separate runs, so the README shows two slightly different sets of numbers. One run that records traces and derives the medians from them would give one source of truth.
- Sort and filter state lives only in React state. Putting it in the URL would make a view shareable and survive reload, and would have made the Playwright scripts simpler (open the URL instead of clicking).
- Fixed 32 px rows and one-line notes were the right call for a POC, but a real table needs resizable columns and wrapped text. I would decide early whether `measureElement` is acceptable, because it changes how the scroll height and "rows on screen" maths work.

### Interview talking points
- Why parsing in a worker is not enough on its own: with every row in the DOM, blocking was about the same on either thread, because rendering 1.1M cells dominates. Virtualize first, then move CPU work off the main thread.
- Streaming parsing: `fetch` body as a `ReadableStream`, `TextDecoder` with `{ stream: true }`, an incremental state machine that survives any chunk split, and progress throttled in the worker rather than the UI.
- Transferables versus structured clone: what each costs, why indices are transferable and row objects are not, and when to switch to columnar typed arrays.
- Stale-result handling as three layers (debounce, drop superseded work in the worker, request ids on return) and why debounce alone fails when a query is slower than typing.
- Stable sorting in both directions with an index tie-break, and why negating the comparator reverses ties.
- Measuring responsiveness: long tasks and Total Blocking Time from a `PerformanceObserver`, `performance.mark()` to bracket actions, and Chrome traces to see which thread did the work. Off the main thread is not faster, it is non-blocking.
- Limits of the approach: browser maximum element height caps a single scroll element near 500k-1M rows at 32 px, and server-sized data belongs in an API, a database, or DuckDB-Wasm in the worker.
- 2026-12-20 (W8 Sun): Add weekly review for 100k-row big table POC
