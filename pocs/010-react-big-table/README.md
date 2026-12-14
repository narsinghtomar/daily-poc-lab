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
- The app checks the fixture is served with a `HEAD` request (no download yet) and tells you to generate it if it is missing

## Run
```bash
yarn install
yarn fixture       # writes public/data/rows-100k.csv (gitignored, about 0.3 s)
yarn dev           # http://localhost:5173, also generates the fixture first if missing
yarn test          # generator unit tests (Vitest)
yarn typecheck && yarn lint
yarn build         # note: the fixture is copied into dist/data/
```

Generator options: `node scripts/generate-fixture.ts --rows 1000000 --seed 7 --out /tmp/big.csv`. Scripts run as TypeScript directly through Node's built-in type stripping (Node 22.18+), so there is no ts-node or build step.

Project created with `yarn create vite . --template react-ts`, then trimmed.

## Layout
| Path | What |
|------|------|
| `src/data/schema.ts` | Columns, `Row` type, fixture URL and size; no DOM or Node APIs |
| `scripts/fixture.ts` | Seeded PRNG (mulberry32), row factory, RFC 4180 field quoting, chunked CSV generator |
| `scripts/generate-fixture.ts` | CLI that streams the CSV to disk |
| `scripts/fixture.test.ts` | Determinism, value ranges, chunk-size independence, round-trip through an RFC 4180 reader |
| `src/App.tsx` | App shell; checks the fixture is served |

## What I'd do in production
- Never ship a 10 MB CSV as a static asset: stream it from object storage with compression (`Content-Encoding: br` brings this file down a lot) or move to a paginated API
- Keep generated fixtures out of git; generate them in CI from a pinned seed and record the hash
- Validate uploads against the schema (column count, types) and report the first bad line rather than failing silently

## Interview talking points
- Why a seeded generator instead of `Math.random()`: reproducible fixtures make performance regressions visible, and failing tests can be replayed exactly
- Why the fixture has nasty rows: splitting on `\n` and `,` would "work" on clean data and silently corrupt about 40% of records here (4 of the 10 note values need quoting)
- Streaming writes with backpressure (`write()` returns false, wait for `drain`) keep memory flat however many rows you ask for

## Daily plan
- [x] Mon: Vite react-ts setup, generate 100k-row CSV fixture
- [ ] Tue: Parse CSV in a Web Worker, progress events to UI
- [ ] Wed: Virtualized table (TanStack Virtual) with sticky header
- [ ] Thu: Sort + filter off main thread
- [ ] Fri: Measure main-thread blocking before/after, record numbers
- [ ] Sat: README with profiler screenshots
- [ ] Sun: weekly review in DEVLOG.md
