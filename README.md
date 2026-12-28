# POC Lab

Small, focused proofs of concept across the stacks I lead: **Node.js, React / Next.js, React Native, Flutter and AI/LLM integration**.

Each POC answers one engineering question, is time-boxed to a week, and ships in daily milestones. Every POC README covers the problem, what it shows, how to run it, what I'd change for production, and the trade-offs.

## POCs

<!-- POC_INDEX_START -->
| # | POC | Stack | Status |
|---|---|---|---|
| 001 | [Node.js rate limiter](pocs/001-node-rate-limiter) | Node.js | Done |
| 002 | [AI diff reviewer](pocs/002-ai-diff-reviewer) | Node.js + AI | Done |
| 003 | [Offline-first task app (Riverpod + Hive)](pocs/003-flutter-offline-todo) | Flutter | Done |
| 004 | [Listings page with App Router, ISR and Server Actions](pocs/004-nextjs-listings-isr) | React / Next.js | Done |
| 005 | [Idempotency keys + transactional outbox for payments-style APIs](pocs/005-node-idempotency-outbox) | Node.js | Done |
| 006 | [Infinite feed with FlashList, pagination and optimistic likes](pocs/006-rn-infinite-feed) | React Native | Done |
| 007 | [RAG over markdown docs with citations](pocs/007-ai-rag-docs) | AI / LLM | Done |
| 008 | [BLoC auth flow with token refresh interceptor (Dio)](pocs/008-flutter-bloc-auth) | Flutter | Done |
| 009 | [Background jobs with BullMQ: retries, DLQ, rate limit](pocs/009-node-job-queue) | Node.js | Done |
| 010 | [100k-row table: virtualization + Web Worker CSV parsing](pocs/010-react-big-table) | React / Next.js | Done |
| 011 | [Offline mutation queue with NetInfo + MMKV](pocs/011-rn-offline-sync) | React Native | Done |
| 012 | [Tool-calling agent over a small REST API](pocs/012-ai-tool-calling-agent) | AI / LLM | In progress |
| 013 | CustomPainter charts with animations + golden tests | Flutter | Planned (week 11) |
| 014 | Realtime notifications with Server-Sent Events | Node.js + Next.js | Planned (week 12) |
<!-- POC_INDEX_END -->

## Featured

- **[001 · Rate limiter](pocs/001-node-rate-limiter):** token bucket vs sliding window, deterministic tests with an injectable clock, `429` + `Retry-After` demo server.
- **[002 · AI diff reviewer](pocs/002-ai-diff-reviewer):** LLM review of `git diff` with validated JSON output, token budgeting, retry with backoff, CI exit codes and an offline mock mode.

## How this repo works

```bash
yarn today        # this week's POC and today's milestone
yarn start-week   # scaffold this week's POC folder
yarn ship         # log + commit + push today's work (refuses if nothing changed)
yarn test         # run tests for the Node POCs
```

The weekly plan lives in [`plan/plan.json`](plan/plan.json). Routine and conventions: [`ROUTINE.md`](ROUTINE.md).
