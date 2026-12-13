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

## Sun
- Wrote the weekly review below. Re-ran the full suite against a local Redis: 52 passing, none skipped.

## Weekly review

### What worked
- Splitting connection profiles on day one: workers block forever on Redis (`maxRetriesPerRequest: null`), producers fail fast. That one decision is why the API can return a clean `503` when Redis is down instead of hanging a request.
- One job contract (`src/email.js`) checked by both the API and the worker. The API rejects bad input early, and the worker still treats a malformed job as `UnrecoverableError`, so a producer bug cannot burn five attempts.
- Mapping `Idempotency-Key` to the BullMQ job id. Dedupe, the DLQ record id and (later) the provider's idempotency key all hang off the same value, so a retry at any layer cannot create a second email or a second dead letter.
- A small failure taxonomy (`invalid_payload`, `rejected`, `transient`, `unexpected`) whose code prefixes `failedReason`. It drives the retry decision, shows up in `GET /emails/:id`, and gives monitoring a label to group by, with no extra storage.
- Writing the DLQ record inside the processor, before BullMQ marks the job failed. A crash between the two is covered by the derived DLQ job id, which the `failed` event approach could not offer.
- Injecting the backoff base and a scripted transport. The retry then DLQ test drives the real worker and real Redis through five attempts in about a second, and asserting the equal-jitter floor instead of exact delays kept it stable.
- Treating graceful shutdown as ordered close steps with a timeout that keeps the process alive. The Thursday bug (an unref'd timer letting the process exit early) would have been invisible without the close-order test.

### What I would change
- The DLQ has no consumer yet. A replay command that re-enqueues a record under its original job id (and deletes it from the DLQ in one step) should have shipped with the DLQ, since an alert you cannot act on is only noise.
- Jobs failed by the stall checker never reach the processor, so they skip the DLQ. I would add a periodic sweep of the failed set (or a `failed` listener as a backup that writes with the same derived id) so every final failure lands in one place.
- A provider 429 currently costs each job an attempt. Mapping it to `worker.rateLimit(retryAfterMs)` pauses the whole queue and is the behaviour the rate limit was meant to give.
- `yarn stats` is a point-in-time snapshot. Rates (failures by code, attempts per job, duration percentiles) need counters, so exporting Prometheus metrics from `QueueEvents` beats extending the JSON.
- Logging is plain `console` strings. One structured line per attempt (job id, attempt, code, duration) would let a single email be traced end to end and would feed the metrics above.
- Integration tests skip when Redis is down, which makes a green run easy to misread. In CI I would start Redis as a service container and fail instead of skipping.

### Interview talking points
- Why a queue at all: `202 Accepted` plus a status URL moves slow, flaky work out of the request path, and the client polls or gets a callback.
- At-least-once delivery: where duplicates come from (crash after the provider accepted, before completion is recorded) and why the job id has to be the idempotency key all the way to the provider.
- Retry policy: retry only what can succeed later, exponential backoff with equal jitter to avoid synchronized retries while keeping a minimum delay, and honouring `Retry-After`.
- Building a DLQ on BullMQ: why it is written inside the processor, why its id is derived from the source job, and why it is never trimmed.
- Rate limiting in Redis per queue versus per process, and why adding workers adds concurrency but not throughput past the limiter.
- SIGTERM versus SIGKILL for an active job: drain and close in order, exit before the orchestrator's grace period, and rely on the stall checker for anything cut off.
- What to page on: oldest waiting job age, DLQ growth and zero workers, rather than raw queue length.
- 2026-12-13 (W7 Sun): Add weekly review for BullMQ job queue POC
