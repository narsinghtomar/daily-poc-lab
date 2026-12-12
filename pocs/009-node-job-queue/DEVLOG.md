# Devlog · 009


## Mon
- Added Docker Compose Redis (AOF, `noeviction`, healthcheck), env config with validation, worker/producer connection profiles, a queue factory with retention defaults, a smoke script and tests (9 passing against a local Redis; the round trip skips when Redis is down).
- Learned: BullMQ workers need `maxRetriesPerRequest: null`, but producers are better off failing fast; one shared connection setting does not fit both.
- 2026-12-07 (W7 Mon): Add Docker Compose Redis and BullMQ setup for job queue POC

## Tue
- Added the producer API (`POST /emails`, `GET /emails/:id`) on `node:http`, a shared send-email contract, idempotency keys mapped to job ids, and a worker with a pluggable log transport. 22 tests passing, including an API -> Redis -> worker round trip.
- Learned: BullMQ custom job ids cannot contain `:` or be plain integers, so the key is validated and prefixed (`email-<key>`). Dedupe only holds while the job is retained, which ties idempotency to `removeOnComplete`.
- 2026-12-08 (W7 Tue): Add send-email producer API and worker with idempotency keys

## Wed
- Added exponential retries with equal jitter (custom `backoffStrategy`, Retry-After aware), a failure taxonomy whose code prefixes `failedReason`, and a `send-email-dlq` dead-letter queue written by the worker on the final failure. 33 tests passing; checked by hand against Redis that 4 attempts back off ~0.1s, 0.2s, 0.4s and then land in the DLQ.
- Learned: BullMQ passes the attempt number that just failed (1 on the first failure) to `backoffStrategy`, and during processing `attemptsMade` counts only earlier attempts, so the last attempt is `attemptsMade + 1 >= attempts`. Writing the DLQ record inside the processor (before BullMQ marks the job failed) survives a worker crash; the `failed` event would not. Jobs failed by the stall checker never reach the processor, so they still only show up in the failed set.
- 2026-12-09 (W7 Wed): Add exponential retries, dead-letter queue and failure reasons to send-email jobs

## Thu
- Added a per-queue rate limit for `send-email` (10/s by default, env overridable, validated) passed as BullMQ's `limiter`, and graceful shutdown for the worker and API: ordered close steps, a timeout that exits 1, and a second signal that exits at once. 45 tests passing, including Redis tests showing two workers share one 2-per-400ms limit and that `worker.close()` lets the active job complete; SIGTERM checked by hand on both processes (exit 0).
- Learned: BullMQ's limiter is global per queue, so `concurrency` and worker count do not raise throughput past it. An unref'd shutdown timer lets the event loop empty while a close step hangs, so the timeout must keep the process alive. Close order matters: the DLQ must stay open until the worker has drained, since a draining job can still be dead-lettered.
- 2026-12-10 (W7 Thu): Add per-queue rate limit and graceful SIGTERM shutdown to the job queue

## Fri
- Added an integration test for the retry then DLQ path: API -> Redis -> worker with the real backoff strategy (40 ms base) -> `send-email-dlq`, with a transport that follows a per-attempt script. Covers exhausted retries (5 attempts, backoff floors, coded failure via the API, one DLQ record), recovery on attempt 3 (completed, empty DLQ) and a permanent 5xx (1 attempt, dead-lettered). 48 tests passing, stable across repeated runs.
- Learned: `job.waitUntilFinished` only rejects on the final failure, not on each retried attempt, so it is the right wait for "landed in the DLQ". Asserting the jitter floor (cap/2) instead of exact delays keeps a timing test deterministic.
- 2026-12-11 (W7 Fri): Add integration test for the retry then dead-letter path of send-email jobs

## Sat
- Wrote the queue design (flow, job lifecycle, at-least-once semantics, ownership, trade-offs) and a monitoring section with the signals to alert on into the README. Added `src/stats.js` and `yarn stats`: counts per state, backlog, oldest waiting job age and DLQ size against thresholds, exit 2 when unhealthy. 52 tests passing, including a Redis test for the snapshot.
- Learned: queue length alone is a weak alert; the age of the oldest waiting job catches dead or too few workers even when the backlog is small. Reading only both ends of the wait list keeps the snapshot O(1) regardless of backlog size.
- 2026-12-12 (W7 Sat): Add queue design, monitoring guide and queue health snapshot to the job queue README
