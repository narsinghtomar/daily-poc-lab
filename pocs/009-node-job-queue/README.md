# 009 · Background jobs with BullMQ: retries, DLQ, rate limit

**Stack:** Node.js · **Week:** 7 · **Status:** in progress

## Problem
Slow or flaky work (sending email, calling third-party APIs) should not run inside an HTTP request. It needs a durable queue that retries transient failures, parks permanent ones in a dead-letter queue, respects provider rate limits and shuts down without losing jobs.

## What this POC shows
- Redis 7 via Docker Compose with AOF persistence, `noeviction` (evicting BullMQ keys would silently drop jobs) and a healthcheck, so `docker compose up --wait` returns only when Redis answers
- Config loaded from `REDIS_URL` / `QUEUE_PREFIX` with validation (`src/config.js`)
- Separate connection profiles (`src/connection.js`): workers use `maxRetriesPerRequest: null` so blocking calls survive a Redis blip; producers fail fast so an API request never hangs on a dead Redis
- Queue factory with a fixed set of queue names and default job options that trim completed jobs and keep failed ones for a week (`src/queues.js`)
- Smoke script and an integration test that enqueue a job, process it with a worker and read the result through `QueueEvents`; the integration test skips when Redis is not running and uses a unique prefix per run

## Run
```bash
yarn install
yarn redis:up      # docker compose up -d --wait redis
yarn smoke         # enqueue + process one job end to end
yarn test          # unit tests; the Redis round trip runs when Redis is up
yarn redis:down
```
Copy `.env.example` to `.env` (or export the variables) to point at another Redis.

## What I'd do in production
- Managed Redis (or a dedicated instance) with `noeviction`, persistence and memory alerts; never share it with a cache that evicts
- TLS (`rediss://`) and an ACL user scoped to the queue prefix

## Interview talking points
- Why `maxRetriesPerRequest: null` on worker connections and a finite value on producers
- Why `noeviction`: queue state lives in Redis keys, so eviction means lost jobs, not a cache miss
- Why trim completed jobs but keep failed ones longer

## Daily plan
- [x] Mon: Docker-compose redis + bullmq setup
- [ ] Tue: Producer API + worker for 'send-email' job
- [ ] Wed: Exponential retries + dead-letter queue + failure reasons
- [ ] Thu: Per-queue rate limit + graceful shutdown on SIGTERM
- [ ] Fri: Integration test for retry then DLQ path
- [ ] Sat: README with queue design and monitoring ideas
- [ ] Sun: weekly review in DEVLOG.md
