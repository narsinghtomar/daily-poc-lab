# 009 · Background jobs with BullMQ: retries, DLQ, rate limit

**Stack:** Node.js · **Week:** 7 · **Status:** in progress

## Problem
Slow or flaky work (sending email, calling third-party APIs) should not run inside an HTTP request. It needs a durable queue that retries transient failures, parks permanent ones in a dead-letter queue, respects provider rate limits and shuts down without losing jobs.

## What this POC shows
- Redis 7 via Docker Compose with AOF persistence, `noeviction` (evicting BullMQ keys would silently drop jobs) and a healthcheck, so `docker compose up --wait` returns only when Redis answers
- Config loaded from `REDIS_URL` / `QUEUE_PREFIX` with validation (`src/config.js`)
- Separate connection profiles (`src/connection.js`): workers use `maxRetriesPerRequest: null` so blocking calls survive a Redis blip; producers fail fast so an API request never hangs on a dead Redis
- Queue factory with a fixed set of queue names and default job options that trim completed jobs and keep failed ones for a week (`src/queues.js`)
- Producer HTTP API on plain `node:http` (`src/api.js`): `POST /emails` validates and enqueues, returning `202` with a `Location`; `GET /emails/:id` reports state, attempts, result and failure reason; `400`/`413`/`415` for bad input and `503` when Redis is down
- One shared job contract (`src/email.js`) checked by both the API and the worker: recipients normalised and de-duplicated, length limits, no line breaks in the subject (header injection), unknown fields dropped
- `Idempotency-Key` header becomes the BullMQ job id, so a client retry returns the existing job instead of sending a second email
- `send-email` worker (`src/worker.js`) with a pluggable transport (`src/transport.js` logs for now); malformed jobs throw `UnrecoverableError` so they are never retried, transport errors are rethrown for BullMQ to retry
- Retry policy (`src/retry.js`): 5 attempts with exponential backoff and equal jitter (delay drawn from [cap/2, cap], cap = 2s * 2^(n-1), max 5 min), registered as a custom BullMQ `backoffStrategy`; a provider `Retry-After` wins when longer
- Failure reasons (`src/failures.js`): every failure is classified as `invalid_payload`, `rejected` (provider 5xx), `transient` (4xx or network) or `unexpected`; the code prefixes BullMQ's `failedReason` and `GET /emails/:id` returns it as `failure: { code, message }`. Non-retryable codes throw `UnrecoverableError`, so no attempts are wasted
- Dead-letter queue (`src/dead-letter.js`, queue `send-email-dlq`): when a failure is final (non-retryable or last attempt) the worker copies the job, its payload, failure reason and attempt count to the DLQ before failing it. DLQ records are never trimmed, and the DLQ job id is derived from the source id so a crash-and-retry cannot write a duplicate
- Per-queue rate limit (`src/rate-limit.js`): `send-email` defaults to 10 jobs per second, overridable with `EMAIL_RATE_MAX` / `EMAIL_RATE_DURATION_MS`. It is passed as BullMQ's `limiter`, which is enforced in Redis for the whole queue, so adding workers adds concurrency but never exceeds the provider's limit; an integration test runs two workers and checks the combined rate
- Graceful shutdown (`src/shutdown.js`): on SIGTERM/SIGINT the worker stops fetching and waits for active jobs (`worker.close()`), then closes the DLQ and Redis; the API stops accepting connections, finishes in-flight requests, then closes the queue. A timeout (`SHUTDOWN_TIMEOUT_MS`, default 25s worker / 10s API) exits 1 so the process never outlives the orchestrator's grace period, and a second signal exits immediately. Jobs cut off by the timeout keep no lock and are picked up again by the stall checker
- Queue health snapshot (`src/stats.js`, `yarn stats`): counts per state, backlog, oldest waiting job age and DLQ size checked against alert thresholds; see Monitoring
- Smoke script and an integration test that enqueue a job, process it with a worker and read the result through `QueueEvents`; the integration test skips when Redis is not running and uses a unique prefix per run
- Retry then DLQ integration test (`test/retry-dlq.integration.test.js`): drives `POST /emails` through the real worker, retry policy (40 ms base so it runs in about a second) and DLQ with a scripted transport. It checks that a job failing every time uses exactly 5 attempts, that each gap respects the equal-jitter floor, that `GET /emails/:id` reports `failed` with `failure.code = transient`, and that exactly one DLQ record holds the payload and reason; that a job recovering on attempt 3 completes with nothing dead-lettered; and that a provider 5xx makes one attempt and is dead-lettered at once

## Queue design
```
client ──POST /emails──▶ API (producer) ──add──▶ send-email ──▶ worker(s) ──▶ transport
   ▲    202 + Location      validate,            (Redis)       validate,
   └──GET /emails/:id──────  idempotency key                    classify failure
                                                   │  retryable, attempts left
                                                   ◀──── delayed (jittered backoff)
                                                   │  final failure
                                                   └──▶ send-email-dlq (never trimmed)
```
- **Job lifecycle:** `waiting` → `active` → `completed`, or back to `delayed` on a retryable failure until attempts run out, then `failed` plus a copy in the DLQ. Completed jobs are trimmed after an hour (max 1000); failed ones stay a week; DLQ records stay until someone replays or deletes them.
- **Delivery semantics:** at least once. A worker crash after the provider accepted a message but before BullMQ records completion means the job runs again, so the job id is the unit of idempotency: the API derives it from `Idempotency-Key`, the DLQ derives its id from it, and a real transport should forward it to the provider.
- **Who owns what:** the API only validates and enqueues (fast, fails fast when Redis is down); workers own retries, classification and dead-lettering; Redis owns ordering, delays, the rate limit and locks. Nothing important lives in process memory, so any process can be killed.
- **Failure policy:** retry only what can succeed later. Bad payloads and provider 5xx fail at once; 4xx and network errors back off exponentially with jitter, honouring `Retry-After`.
- **Throughput:** `concurrency × workers` sets parallelism, the queue limiter (10/s) caps what the provider sees. Scale workers for latency, not to raise the cap.
- **Trade-offs taken:** one Redis is a single point of failure (use managed Redis with replication); FIFO only, no priorities; the DLQ is written by the processor, so jobs failed by the stall checker show up only in the failed set.

## Monitoring
`yarn stats` prints a JSON snapshot (`src/stats.js`): counts per state, backlog (`waiting + prioritized + delayed`), age of the oldest waiting job and DLQ size, plus `healthy` and `alerts`. It exits 2 when a threshold is breached, so it can back a cron check or a probe. Thresholds come from `STATS_MAX_BACKLOG` (1000), `STATS_MAX_OLDEST_WAIT_MS` (300000) and `STATS_MAX_DEAD_LETTERS` (0).

What to watch and alert on:
| Signal | Why | Alert when |
|---|---|---|
| Oldest waiting job age | The latency users feel; catches stuck or too few workers even when the backlog is small | > 5 min |
| Backlog (waiting + delayed) | Workers not keeping up, or a provider outage pushing jobs into retry | growing for 15 min, or > 1000 |
| DLQ size | Every record is a message that was never sent | any increase |
| Failure rate by code (`rejected`, `transient`, `invalid_payload`) | `rejected` spikes point at content or account issues, `transient` at the provider, `invalid_payload` at a producer bug | `rejected` or `invalid_payload` > 0 sustained; `transient` > 20% of attempts |
| Attempts per completed job | Rising means the provider is flaky even if jobs eventually succeed | p95 > 2 |
| Job duration (processedOn → finishedOn) | Must stay well below `SHUTDOWN_TIMEOUT_MS` and the lock duration | p99 > 10 s |
| Stalled jobs (`stalled` event) | A worker died or blocked the event loop past its lock | any |
| Active workers (`queue.getWorkers()`) | Zero workers means the backlog will only grow | 0 for 2 min |
| Redis memory, evictions, connected clients | Queue state is Redis keys; `evicted_keys > 0` means lost jobs | memory > 80%, evictions > 0 |

Ideas for the next step:
- Export the snapshot as Prometheus gauges (`queue_jobs{state}`, `queue_oldest_wait_seconds`, `queue_dead_letters`) from a small sidecar, and count `completed`/`failed` from `QueueEvents` as counters labelled by failure code
- Log one structured line per attempt (job id, attempt, code, duration) so a single email can be traced from `POST /emails` to the provider message id
- A read-only dashboard (Bull Board or similar) behind auth for browsing failed jobs and DLQ records, plus a replay command that re-enqueues a DLQ record under its original job id
- Synthetic check: enqueue a canary job to a test address every few minutes and alert if it does not complete

## Run
```bash
yarn install
yarn redis:up      # docker compose up -d --wait redis
yarn smoke         # enqueue + process one job end to end
yarn worker        # terminal 1: send-email worker (WORKER_CONCURRENCY, EMAIL_RATE_MAX, EMAIL_RATE_DURATION_MS)
yarn api           # terminal 2: producer API on PORT (default 3009)
yarn stats         # queue health snapshot as JSON; exit 2 when a threshold is breached
curl -X POST localhost:3009/emails \
  -H 'content-type: application/json' -H 'idempotency-key: welcome-user-42' \
  -d '{"to":"user@example.com","subject":"Welcome","text":"Hi there"}'
curl localhost:3009/emails/email-welcome-user-42
yarn test          # unit + API tests; the Redis round trips, retry -> DLQ, rate limit, close and stats tests run when Redis is up
# Ctrl+C (SIGINT) or kill -TERM <pid> drains the worker/API and exits 0
yarn redis:down
```
Copy `.env.example` to `.env` (or export the variables) to point at another Redis.

## What I'd do in production
- Managed Redis (or a dedicated instance) with `noeviction`, persistence and memory alerts; never share it with a cache that evicts
- TLS (`rediss://`) and an ACL user scoped to the queue prefix
- Alert on DLQ size and on the rate of `rejected` vs `transient` failures; add a replay command that re-enqueues dead letters after a fix
- Real transport (SMTP or provider SDK) that throws `TransportError` with `permanent` set from the reply code and passes the job id as the provider's idempotency key, so a retry after a timeout cannot double-send
- Set `SHUTDOWN_TIMEOUT_MS` below the platform's kill grace period (Kubernetes `terminationGracePeriodSeconds` defaults to 30s) and keep jobs shorter than it, or make them resumable
- Map a provider 429 to `worker.rateLimit(retryAfterMs)` so the whole queue pauses, instead of each job burning an attempt
- Auth and per-client quotas on the producer API; store large bodies/templates elsewhere and enqueue a reference, not the content

## Interview talking points
- Why `maxRetriesPerRequest: null` on worker connections and a finite value on producers
- Why `noeviction`: queue state lives in Redis keys, so eviction means lost jobs, not a cache miss
- Why trim completed jobs but keep failed ones longer
- Why the API returns `202 Accepted` plus a status URL instead of `200` after sending
- How the idempotency key maps to a job id, and why that dedupes only while the job is still retained
- Why validation runs in the worker too, and why a bad payload is unrecoverable while an SMTP 4xx is retryable and a 5xx is not
- Why jitter on exponential backoff, and why equal jitter instead of full jitter
- Why BullMQ needs a hand-rolled DLQ, and why the job is dead-lettered inside the processor rather than from the `failed` event
- Why the rate limit lives on the queue (in Redis) and not in each worker process
- What happens to an active job when the worker gets SIGTERM, and when it gets SIGKILL
- Why oldest-job age is a better alert than queue length, and what to page on vs only chart
- How to test retries and backoff against real Redis without slow tests: inject the backoff base and a scripted transport, assert on floors rather than exact delays

## Daily plan
- [x] Mon: Docker-compose redis + bullmq setup
- [x] Tue: Producer API + worker for 'send-email' job
- [x] Wed: Exponential retries + dead-letter queue + failure reasons
- [x] Thu: Per-queue rate limit + graceful shutdown on SIGTERM
- [x] Fri: Integration test for retry then DLQ path
- [x] Sat: README with queue design and monitoring ideas
- [ ] Sun: weekly review in DEVLOG.md
