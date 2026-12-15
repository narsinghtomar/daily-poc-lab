# Devlog · 010

## Mon
- Set up Vite + React 19 + TypeScript, a seeded 100k-row CSV fixture generator (about 10 MB, 0.3 s, streamed with backpressure) and 12 Vitest tests, including a round trip through an RFC 4180 reader. Typecheck, lint and build are clean.
- Learned: Vite's SPA fallback answers a missing `/data/rows-100k.csv` with `200 text/html`, so checking `res.ok` alone reports a missing fixture as present; the app also checks the content type.
- 2026-12-14 (W8 Mon): Add Vite React TypeScript setup and seeded 100k-row CSV fixture generator for big table POC

## Tue
- Added an incremental RFC 4180 parser and a Web Worker that streams the fixture, parses it and posts throttled progress (bytes and rows) to a progress bar. 100,000 rows in about 450 ms of worker time; 24 Vitest tests, typecheck, lint and build clean; checked end to end in headless Chromium.
- Learned: the worker's own `self` type comes from the WebWorker lib, which clashes with DOM in one tsconfig, so the worker declares the two members it uses instead.
- 2026-12-15 (W8 Tue): Parse the 100k-row CSV in a Web Worker with streamed progress events to the UI
