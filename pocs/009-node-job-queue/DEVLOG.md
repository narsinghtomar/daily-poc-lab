# Devlog · 009


## Mon
- Added Docker Compose Redis (AOF, `noeviction`, healthcheck), env config with validation, worker/producer connection profiles, a queue factory with retention defaults, a smoke script and tests (9 passing against a local Redis; the round trip skips when Redis is down).
- Learned: BullMQ workers need `maxRetriesPerRequest: null`, but producers are better off failing fast; one shared connection setting does not fit both.
- 2026-12-07 (W7 Mon): Add Docker Compose Redis and BullMQ setup for job queue POC

## Tue
- Added the producer API (`POST /emails`, `GET /emails/:id`) on `node:http`, a shared send-email contract, idempotency keys mapped to job ids, and a worker with a pluggable log transport. 22 tests passing, including an API -> Redis -> worker round trip.
- Learned: BullMQ custom job ids cannot contain `:` or be plain integers, so the key is validated and prefixed (`email-<key>`). Dedupe only holds while the job is retained, which ties idempotency to `removeOnComplete`.
- 2026-12-08 (W7 Tue): Add send-email producer API and worker with idempotency keys
